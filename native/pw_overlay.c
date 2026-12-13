/*
 * pipe-vmic-overlay — Native Wayland wlr-layer-shell Overlay for pipe-vmic
 *
 * Uses GTK4 + gtk4-layer-shell + WebKitGTK 6.0 to display a frameless,
 * transparent OVERLAY-layer Spotlight composer on top of any Wayland window
 * or fullscreen game (Hyprland, Niri, Sway, River, etc.).
 *
 * Supports 0ms instant toggle via Unix domain socket:
 *   - First invocation (or `--daemon`) launches and pre-warms the WebView.
 *   - Subsequent `pipe-vmic-overlay` calls send "toggle" over the socket and exit.
 */

#include <errno.h>
#include <gio/gio.h>
#include <gtk/gtk.h>
#include <gtk4-layer-shell.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>
#include <webkit/webkit.h>

typedef struct {
    GtkWindow *window;
    WebKitWebView *webview;
    gboolean start_hidden;
    char url[512];
    char sock_path[256];
    int listen_fd;
    guint sock_watch_id;
} OverlayApp;

static void get_socket_path(char *buf, size_t len) {
    const char *xdg = getenv("XDG_RUNTIME_DIR");
    if (!xdg || !xdg[0]) xdg = "/tmp";
    snprintf(buf, len, "%s/pipe-vmic-overlay.sock", xdg);
}

static gboolean send_ipc_command(const char *sock_path, const char *cmd) {
    int fd = socket(AF_UNIX, SOCK_STREAM, 0);
    if (fd < 0) return FALSE;

    struct sockaddr_un addr;
    memset(&addr, 0, sizeof(addr));
    addr.sun_family = AF_UNIX;
    strncpy(addr.sun_path, sock_path, sizeof(addr.sun_path) - 1);

    if (connect(fd, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
        close(fd);
        return FALSE;
    }

    ssize_t _w = write(fd, cmd, strlen(cmd));
    (void)_w;
    close(fd);
    return TRUE;
}

static gboolean deferred_redraw_and_focus(gpointer user_data) {
    OverlayApp *app = (OverlayApp *)user_data;
    if (app->window && gtk_widget_get_visible(GTK_WIDGET(app->window))) {
        gtk_widget_queue_draw(GTK_WIDGET(app->window));
        if (app->webview) {
            gtk_widget_queue_allocate(GTK_WIDGET(app->webview));
        gtk_widget_queue_draw(GTK_WIDGET(app->webview));
            gtk_widget_grab_focus(GTK_WIDGET(app->webview));
            webkit_web_view_evaluate_javascript(
                app->webview,
                "window.__pipeVmicOverlayShow && window.__pipeVmicOverlayShow();",
                -1,
                NULL,
                NULL,
                NULL,
                NULL,
                NULL
            );
        }
    }
    return G_SOURCE_REMOVE;
}

static void show_overlay(OverlayApp *app) {
    if (!app->window) return;
    gtk_layer_set_keyboard_mode(app->window, GTK_LAYER_SHELL_KEYBOARD_MODE_EXCLUSIVE);
    gtk_widget_set_visible(GTK_WIDGET(app->window), TRUE);
    gtk_window_present(app->window);
    gtk_widget_queue_draw(GTK_WIDGET(app->window));
    if (app->webview) {
        gtk_widget_queue_allocate(GTK_WIDGET(app->webview));
        gtk_widget_queue_draw(GTK_WIDGET(app->webview));
        gtk_widget_grab_focus(GTK_WIDGET(app->webview));
        webkit_web_view_evaluate_javascript(
            app->webview,
            "window.__pipeVmicOverlayShow && window.__pipeVmicOverlayShow();",
            -1,
            NULL,
            NULL,
            NULL,
            NULL,
            NULL
        );
    }
    /* Schedule a second redraw+focus after the Wayland frame is mapped to prevent stale blank tiles */
    g_timeout_add(40, deferred_redraw_and_focus, app);
}

static void hide_overlay(OverlayApp *app) {
    if (!app->window) return;
    gtk_layer_set_keyboard_mode(app->window, GTK_LAYER_SHELL_KEYBOARD_MODE_NONE);
    gtk_widget_set_visible(GTK_WIDGET(app->window), FALSE);
}

static void toggle_overlay(OverlayApp *app) {
    if (!app->window) return;
    if (gtk_widget_get_visible(GTK_WIDGET(app->window))) {
        hide_overlay(app);
    } else {
        show_overlay(app);
    }
}

static gboolean on_ipc_readable(GIOChannel *src, GIOCondition cond, gpointer user_data) {
    (void)src;
    (void)cond;
    OverlayApp *app = (OverlayApp *)user_data;

    int client = accept(app->listen_fd, NULL, NULL);
    if (client < 0) return G_SOURCE_CONTINUE;

    char buf[64];
    ssize_t n = read(client, buf, sizeof(buf) - 1);
    close(client);
    if (n <= 0) return G_SOURCE_CONTINUE;
    buf[n] = '\0';

    if (strncmp(buf, "toggle", 6) == 0) {
        toggle_overlay(app);
    } else if (strncmp(buf, "show", 4) == 0) {
        show_overlay(app);
    } else if (strncmp(buf, "hide", 4) == 0) {
        hide_overlay(app);
    } else if (strncmp(buf, "quit", 4) == 0) {
        g_application_quit(G_APPLICATION(gtk_window_get_application(app->window)));
    }

    return G_SOURCE_CONTINUE;
}

static gboolean setup_ipc_server(OverlayApp *app) {
    unlink(app->sock_path);
    int fd = socket(AF_UNIX, SOCK_STREAM | SOCK_NONBLOCK, 0);
    if (fd < 0) return FALSE;

    struct sockaddr_un addr;
    memset(&addr, 0, sizeof(addr));
    addr.sun_family = AF_UNIX;
    strncpy(addr.sun_path, app->sock_path, sizeof(addr.sun_path) - 1);

    if (bind(fd, (struct sockaddr *)&addr, sizeof(addr)) < 0) {
        close(fd);
        return FALSE;
    }
    if (listen(fd, 8) < 0) {
        close(fd);
        return FALSE;
    }

    app->listen_fd = fd;
    GIOChannel *ch = g_io_channel_unix_new(fd);
    app->sock_watch_id = g_io_add_watch(ch, G_IO_IN, on_ipc_readable, app);
    g_io_channel_unref(ch);
    return TRUE;
}

static void on_js_message(
    WebKitUserContentManager *manager,
    JSCValue *value,
    gpointer user_data
) {
    (void)manager;
    OverlayApp *app = (OverlayApp *)user_data;
    if (!jsc_value_is_string(value)) return;
    char *msg = jsc_value_to_string(value);
    if (!msg) return;

    if (strcmp(msg, "hide") == 0) {
        hide_overlay(app);
    } else if (strcmp(msg, "show") == 0) {
        show_overlay(app);
    }

    g_free(msg);
}

static gboolean on_key_pressed(
    GtkEventControllerKey *ctrl,
    guint keyval,
    guint keycode,
    GdkModifierType state,
    gpointer user_data
) {
    (void)ctrl;
    (void)keycode;
    (void)state;
    OverlayApp *app = (OverlayApp *)user_data;
    if (keyval == GDK_KEY_Escape) {
        /* Let WebView handle Esc first if a palette/drawer is open;
           Shift+Esc always force-hides immediately. */
        if (state & GDK_SHIFT_MASK) {
            hide_overlay(app);
            return TRUE;
        }
    }
    return FALSE;
}

static gboolean retry_load_url(gpointer user_data) {
    OverlayApp *app = (OverlayApp *)user_data;
    if (app->webview) {
        webkit_web_view_load_uri(app->webview, app->url);
    }
    return G_SOURCE_REMOVE;
}

static gboolean on_load_failed(
    WebKitWebView *wv,
    WebKitLoadEvent load_event,
    gchar *failing_uri,
    GError *error,
    gpointer user_data
) {
    (void)wv;
    (void)load_event;
    (void)failing_uri;
    (void)error;
    OverlayApp *app = (OverlayApp *)user_data;
    g_timeout_add_seconds(2, retry_load_url, app);
    return TRUE;
}

static void on_activate(GtkApplication *gtk_app, gpointer user_data) {
    OverlayApp *app = (OverlayApp *)user_data;

    g_application_hold(G_APPLICATION(gtk_app));

    GtkWidget *win = gtk_application_window_new(gtk_app);
    app->window = GTK_WINDOW(win);
    gtk_window_set_title(app->window, "pipe-vmic-overlay");
    gtk_window_set_decorated(app->window, FALSE);

    /* Transparent GTK window CSS */
    GtkCssProvider *css = gtk_css_provider_new();
    gtk_css_provider_load_from_string(
        css,
        "window, window.background { background: transparent; background-color: transparent; }"
    );
    gtk_style_context_add_provider_for_display(
        gdk_display_get_default(),
        GTK_STYLE_PROVIDER(css),
        GTK_STYLE_PROVIDER_PRIORITY_APPLICATION
    );
    g_object_unref(css);

    /* Configure Wayland wlr-layer-shell OVERLAY layer spanning full screen
       so clicking outside the centered card cleanly dismisses the overlay */
    if (gtk_layer_is_supported()) {
        gtk_layer_init_for_window(app->window);
        gtk_layer_set_namespace(app->window, "pipe-vmic-overlay");
        gtk_layer_set_layer(app->window, GTK_LAYER_SHELL_LAYER_OVERLAY);
        gtk_layer_set_anchor(app->window, GTK_LAYER_SHELL_EDGE_TOP, TRUE);
        gtk_layer_set_anchor(app->window, GTK_LAYER_SHELL_EDGE_BOTTOM, TRUE);
        gtk_layer_set_anchor(app->window, GTK_LAYER_SHELL_EDGE_LEFT, TRUE);
        gtk_layer_set_anchor(app->window, GTK_LAYER_SHELL_EDGE_RIGHT, TRUE);
        gtk_layer_set_exclusive_zone(app->window, -1);
        gtk_layer_set_keyboard_mode(
            app->window,
            app->start_hidden ? GTK_LAYER_SHELL_KEYBOARD_MODE_NONE : GTK_LAYER_SHELL_KEYBOARD_MODE_EXCLUSIVE
        );
    } else {
        gtk_window_set_default_size(app->window, 760, 520);
    }

    /* WebKitGTK 6.0 with JS->Native message handler */
    WebKitUserContentManager *ucm = webkit_user_content_manager_new();
    g_signal_connect(ucm, "script-message-received::overlay", G_CALLBACK(on_js_message), app);
    webkit_user_content_manager_register_script_message_handler(ucm, "overlay", NULL);

    WebKitWebView *wv = WEBKIT_WEB_VIEW(g_object_new(
        WEBKIT_TYPE_WEB_VIEW,
        "user-content-manager", ucm,
        NULL
    ));
    app->webview = wv;

    GdkRGBA transparent = { 0.0, 0.0, 0.0, 0.0 };
    webkit_web_view_set_background_color(wv, &transparent);

    WebKitSettings *settings = webkit_web_view_get_settings(wv);
    webkit_settings_set_enable_javascript(settings, TRUE);
    webkit_settings_set_enable_developer_extras(settings, FALSE);
    webkit_settings_set_hardware_acceleration_policy(
        settings,
        WEBKIT_HARDWARE_ACCELERATION_POLICY_NEVER
    );

    gtk_window_set_child(app->window, GTK_WIDGET(wv));

    GtkEventController *key_ctrl = gtk_event_controller_key_new();
    g_signal_connect(key_ctrl, "key-pressed", G_CALLBACK(on_key_pressed), app);
    gtk_widget_add_controller(win, key_ctrl);

    g_signal_connect(wv, "load-failed", G_CALLBACK(on_load_failed), app);
    webkit_web_view_load_uri(wv, app->url);

    setup_ipc_server(app);

    if (app->start_hidden) {
        gtk_widget_set_visible(win, FALSE);
    } else {
        show_overlay(app);
    }
}

int main(int argc, char **argv) {
    OverlayApp app;
    memset(&app, 0, sizeof(app));
    app.listen_fd = -1;

    int port = 17420;
    const char *ipc_cmd = "toggle";

    for (int i = 1; i < argc; i++) {
        if (strcmp(argv[i], "--daemon") == 0) {
            app.start_hidden = TRUE;
        } else if (strcmp(argv[i], "--hide") == 0) {
            ipc_cmd = "hide";
        } else if (strcmp(argv[i], "--show") == 0) {
            ipc_cmd = "show";
        } else if (strcmp(argv[i], "--quit") == 0) {
            ipc_cmd = "quit";
        } else if (strcmp(argv[i], "--port") == 0 && i + 1 < argc) {
            port = atoi(argv[++i]);
        } else if (strcmp(argv[i], "-h") == 0 || strcmp(argv[i], "--help") == 0) {
            printf(
                "pipe-vmic-overlay — Native Wayland wlr-layer-shell Overlay\n"
                "Usage:\n"
                "  pipe-vmic-overlay [--port 17420]          Toggle overlay (starts daemon on first run)\n"
                "  pipe-vmic-overlay --daemon [--port 17420] Pre-warm hidden overlay in background\n"
                "  pipe-vmic-overlay --show | --hide | --quit\n"
            );
            return 0;
        }
    }

    get_socket_path(app.sock_path, sizeof(app.sock_path));
    snprintf(app.url, sizeof(app.url), "http://127.0.0.1:%d/?mode=overlay", port);

    /* If an overlay instance is already pre-warmed, send IPC command for 0ms toggle! */
    if (!app.start_hidden) {
        if (send_ipc_command(app.sock_path, ipc_cmd)) {
            return 0;
        }
        if (strcmp(ipc_cmd, "hide") == 0 || strcmp(ipc_cmd, "quit") == 0) {
            return 0;
        }
    } else {
        /* Daemon mode: if already running, exit cleanly */
        if (send_ipc_command(app.sock_path, "noop")) {
            return 0;
        }
    }

    GtkApplication *gtk_app = gtk_application_new(
        "dev.purilin.pipe_vmic.overlay",
        G_APPLICATION_NON_UNIQUE
    );
    g_signal_connect(gtk_app, "activate", G_CALLBACK(on_activate), &app);

    int status = g_application_run(G_APPLICATION(gtk_app), 0, NULL);
    if (app.listen_fd >= 0) {
        close(app.listen_fd);
        unlink(app.sock_path);
    }
    g_object_unref(gtk_app);
    return status;
}
