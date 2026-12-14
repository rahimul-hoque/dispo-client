package com.chypher.dispo;

import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebBackForwardList;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Must be registered before super.onCreate() so the bridge sees it.
        registerPlugin(InAppNavigationPlugin.class);
        super.onCreate(savedInstanceState);

        // Android's back button goes to the previous page, like a browser,
        // instead of closing the app. Only on the very first page does it
        // leave the app.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView != null && webView.canGoBack()) {
                    webView.goBackOrForward(stepsBack(webView));
                    return;
                }
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            }
        });
    }

    // How far back to go. Normally one page. But when back is pressed on a
    // Dispo page right after a payment, the pages before it are PayStation /
    // bKash / bank pages that are finished and can't be used again, so skip
    // over all of them to the Dispo page the customer came from.
    private int stepsBack(WebView webView) {
        WebBackForwardList history = webView.copyBackForwardList();
        int current = history.getCurrentIndex();
        if (current <= 0 || !isAppPage(history.getItemAtIndex(current).getUrl())) return -1;

        for (int i = current - 1; i >= 0; i--) {
            if (isAppPage(history.getItemAtIndex(i).getUrl())) return i - current;
        }
        return -1;
    }

    private boolean isAppPage(String url) {
        String appHost = Uri.parse(getBridge().getAppUrl()).getHost();
        String host = url == null ? null : Uri.parse(url).getHost();
        return host != null && host.equalsIgnoreCase(appHost);
    }
}
