package com.chypher.dispo;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.net.URISyntaxException;
import java.util.Locale;

/**
 * Keeps every web page inside the Dispo app.
 *
 * By default Capacitor hands any link outside server.allowNavigation to the
 * system browser (Chrome) — which is what happened with the PayStation
 * payment page, bank/OTP pages and the server's payment return page. We
 * can't simply allow "*" there, because allowNavigation also decides which
 * sites may call native plugins (Bluetooth, camera, push). This plugin
 * instead tells Capacitor to load every http(s) page in the WebView, while
 * native access stays limited to the Dispo site.
 *
 * Non-web links (bkash://, intent://, tel:, mailto:) open the matching app,
 * never a browser.
 */
@CapacitorPlugin(name = "InAppNavigation")
public class InAppNavigationPlugin extends Plugin {

    @Override
    public Boolean shouldOverrideLoad(Uri url) {
        String scheme = url.getScheme();
        if (scheme == null) return null;
        scheme = scheme.toLowerCase(Locale.ROOT);

        if (scheme.equals("http") || scheme.equals("https")) {
            return false; // load inside the app
        }
        if (scheme.equals("intent")) {
            return openIntentUrl(url.toString());
        }

        // Custom app schemes (e.g. a wallet app's deep link), tel:, mailto:.
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, url);
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            getActivity().startActivity(intent);
        } catch (ActivityNotFoundException ignored) {
            // No app for it — stay on the current page.
        }
        return true;
    }

    // Payment pages use intent:// links to open wallet apps such as bKash.
    private Boolean openIntentUrl(String raw) {
        Intent intent;
        try {
            intent = Intent.parseUri(raw, Intent.URI_INTENT_SCHEME);
        } catch (URISyntaxException e) {
            return true;
        }

        // An intent that just wraps a web address (often aimed at Chrome):
        // open the address here instead.
        Uri data = intent.getData();
        if (data != null && data.getScheme() != null && data.getScheme().toLowerCase(Locale.ROOT).startsWith("http")) {
            getBridge().getWebView().loadUrl(data.toString());
            return true;
        }

        // Only let the link open apps the way a browser would allow.
        intent.addCategory(Intent.CATEGORY_BROWSABLE);
        intent.setComponent(null);
        intent.setSelector(null);
        try {
            getActivity().startActivity(intent);
        } catch (ActivityNotFoundException e) {
            // Wallet app not installed: use the page's web fallback, in the app.
            String fallback = intent.getStringExtra("browser_fallback_url");
            if (fallback != null && fallback.toLowerCase(Locale.ROOT).startsWith("http")) {
                getBridge().getWebView().loadUrl(fallback);
            }
        }
        return true;
    }
}
