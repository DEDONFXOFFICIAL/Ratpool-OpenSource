package xyz.ratpool.app;

import android.content.ComponentName;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.browser.customtabs.CustomTabColorSchemeParams;
import androidx.browser.customtabs.CustomTabsClient;
import androidx.browser.customtabs.CustomTabsIntent;
import androidx.browser.customtabs.CustomTabsServiceConnection;
import androidx.browser.customtabs.CustomTabsSession;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

/**
 * RatPool for Android: the game, bundled inside the app and served from
 * https://app.ratpool.example (from inside the APK) in the app's own web view.
 *
 * Two things here that the stock Capacitor activity does not do:
 *
 * Full screen. The game is landscape-only and fills the whole display, the
 * camera cutout included (the page keeps its controls clear of the camera with
 * the safe-area insets); the system bars hide and come back only on a swipe.
 *
 * Google's sign-in, full screen. It is the only page that ever leaves the
 * game, and Google does not allow it inside an app's web view, so it opens in
 * a Custom Tab (Chrome's, warmed up at launch): Google's account list fills
 * the screen, the player picks one, Privy sends the result to
 * https://www.ratpool.example/app-auth, which redirects to ratpool://auth (see
 * api/app-auth.ts and the manifest), and the tab closes back into the game.
 */
public class MainActivity extends BridgeActivity {
    private static final String[] CHROME = {
        "com.android.chrome", "com.chrome.beta", "com.chrome.dev", "com.chrome.canary",
    };

    /** A warmed-up session with Chrome, so the sign-in page opens fast. Null until connected. */
    private CustomTabsSession tabs;
    private boolean tabsBound;
    private final CustomTabsServiceConnection tabsConnection = new CustomTabsServiceConnection() {
        @Override
        public void onCustomTabsServiceConnected(ComponentName name, CustomTabsClient client) {
            client.warmup(0);
            tabs = client.newSession(null);
        }

        @Override
        public void onServiceDisconnected(ComponentName name) {
            tabs = null;
        }
    };

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(InstallInvitePlugin.class);
        super.onCreate(savedInstanceState);
        goFullScreen();
        String chrome = installedChrome();
        if (chrome != null) {
            try {
                tabsBound = CustomTabsClient.bindCustomTabsService(this, chrome, tabsConnection);
            } catch (RuntimeException ignored) {
                // Some phones refuse; the sign-in simply opens as a full tab.
            }
        }
        bridge.getWebView().setWebViewClient(new BridgeWebViewClient(bridge) {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (request.isForMainFrame() && "https".equals(url.getScheme())
                        && "play.google.com".equals(url.getHost())
                        && "/store/apps/details".equals(url.getPath())
                        && getPackageName().equals(url.getQueryParameter("id"))) {
                    openPlayStore(url);
                    return true;
                }
                if (!bridge.getHost().equals(url.getHost()) && request.isForMainFrame()) {
                    openSecureTab(url);
                    return true;
                }
                return super.shouldOverrideUrlLoading(view, request);
            }
        });
    }

    @Override
    public void onDestroy() {
        if (tabsBound) {
            try {
                unbindService(tabsConnection);
            } catch (RuntimeException ignored) {
                // already gone
            }
        }
        super.onDestroy();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        // Coming back from the sign-in tab or a notification shade: hide the bars again.
        if (hasFocus) goFullScreen();
    }

    private void goFullScreen() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }
        WindowInsetsControllerCompat bars =
            WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        bars.hide(WindowInsetsCompat.Type.systemBars());
        bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
    }

    private void openSecureTab(Uri url) {
        // Full screen, the way other apps' Google sign-in looks: Google's page
        // slides up with the account list, the player picks one, and the tab
        // closes itself back into the game (the ratpool://auth return). It was
        // a side sheet over the game, which the owner found unprofessional — a
        // half-browser beside a running game. Chrome is warmed up on launch
        // (onCreate), so the page is quick to appear.
        CustomTabsIntent.Builder b = tabs != null ? new CustomTabsIntent.Builder(tabs) : new CustomTabsIntent.Builder();
        b.setDefaultColorSchemeParams(
                new CustomTabColorSchemeParams.Builder()
                    .setToolbarColor(0xFF0D0B0A)
                    .setNavigationBarColor(0xFF0D0B0A)
                    .build())
            .setShowTitle(true)
            .setUrlBarHidingEnabled(true)
            .setShareState(CustomTabsIntent.SHARE_STATE_OFF)
            .setStartAnimations(this, android.R.anim.fade_in, android.R.anim.fade_out)
            .setExitAnimations(this, android.R.anim.fade_in, android.R.anim.fade_out);
        CustomTabsIntent tab = b.build();
        String chrome = installedChrome();
        if (chrome != null) tab.intent.setPackage(chrome);
        tab.launchUrl(this, url);
    }

    /** Prefer the Google Play app; never send an update to an APK website. */
    private void openPlayStore(Uri listing) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, listing).setPackage("com.android.vending"));
        } catch (ActivityNotFoundException noPlayStore) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, listing));
            } catch (ActivityNotFoundException noBrowser) {
                Toast.makeText(this, "Google Play could not be opened on this device.", Toast.LENGTH_LONG).show();
            }
        }
    }

    private String installedChrome() {
        PackageManager pm = getPackageManager();
        for (String pkg : CHROME) {
            try {
                if (pm.getApplicationInfo(pkg, 0).enabled) return pkg;
            } catch (PackageManager.NameNotFoundException ignored) {
                // not installed; try the next one
            }
        }
        return null;
    }
}
