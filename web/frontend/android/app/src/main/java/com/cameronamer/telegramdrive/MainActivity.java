package com.cameronamer.telegramdrive;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.webkit.WebView;

import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;

public class MainActivity extends BridgeActivity {
    /** Shared files larger than this are not copied into the WebView. */
    private static final int MAX_SHARE_BYTES = 25 * 1024 * 1024;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);

        // Hardware / gesture Back: let the web app close dialogs and drawers
        // first. Only exit when the web app reports nothing to close.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                dispatchBack();
            }
        });

        handleShareIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleShareIntent(intent);
    }

    private WebView webView() {
        try {
            return getBridge() != null ? getBridge().getWebView() : null;
        } catch (Exception e) {
            return null;
        }
    }

    private void dispatchBack() {
        WebView webView = webView();
        if (webView == null) {
            finish();
            return;
        }
        webView.evaluateJavascript(
                "(function(){try{return window.__tdHandleBack ? !!window.__tdHandleBack() : false;}catch(e){return false;}})()",
                value -> {
                    if (!"true".equals(value)) {
                        if (webView.canGoBack()) {
                            webView.goBack();
                        } else {
                            finish();
                        }
                    }
                });
    }

    private static String quote(String s) {
        return s == null ? "''" : JSONObject.quote(s);
    }

    /** Send shared text or one file from other apps into Telegram Drive. */
    @SuppressWarnings("deprecation")
    private void handleShareIntent(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        try {
        String type = intent.getType();
        String js = null;

        if (type != null && type.startsWith("text/")) {
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (text != null && !text.isEmpty()) {
                js = "window.dispatchEvent(new CustomEvent('td:share',{detail:{text:" + quote(text) + "}}));";
            }
        } else {
            Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (uri != null) {
                try (InputStream in = getContentResolver().openInputStream(uri)) {
                    if (in != null) {
                        ByteArrayOutputStream buf = new ByteArrayOutputStream();
                        byte[] chunk = new byte[8192];
                        int n;
                        int total = 0;
                        while ((n = in.read(chunk)) > 0 && total < MAX_SHARE_BYTES) {
                            buf.write(chunk, 0, n);
                            total += n;
                        }
                        if (total > 0) {
                            String mime = getContentResolver().getType(uri);
                            if (mime == null || mime.isEmpty()) mime = "application/octet-stream";
                            String name = uri.getLastPathSegment();
                            if (name == null || name.isEmpty()) name = "shared-file";
                            String dataUrl = "data:" + mime + ";base64,"
                                    + Base64.encodeToString(buf.toByteArray(), Base64.NO_WRAP);
                            js = "window.dispatchEvent(new CustomEvent('td:share',{detail:{fileName:"
                                    + quote(name) + ",mime:" + quote(mime) + ",dataUrl:" + quote(dataUrl) + "}}));";
                        }
                    }
                } catch (Exception ignored) {
                    // Unreadable share source: ignore instead of crashing.
                }
            }
        }

        if (js == null) return;
        final String script = js;
        WebView webView = webView();
        if (webView != null) {
            webView.post(() -> webView.evaluateJavascript(script, null));
        }
        // Do not handle the same share again when the app resumes.
        intent.setAction(Intent.ACTION_MAIN);
        } catch (Exception ignored) {
            // Never crash the activity because of a share intent.
        }
    }
}
