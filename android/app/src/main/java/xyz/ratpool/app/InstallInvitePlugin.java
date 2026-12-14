package xyz.ratpool.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;

import com.android.installreferrer.api.InstallReferrerClient;
import com.android.installreferrer.api.InstallReferrerStateListener;
import com.android.installreferrer.api.ReferrerDetails;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.concurrent.atomic.AtomicBoolean;

/** Reads Play's original install attribution without changing player accounts.
 * Successful reads are cached per installation; a timeout lets the existing
 * clipboard/network recovery paths continue on unsupported/offline devices. */
@CapacitorPlugin(name = "InstallInvite")
public class InstallInvitePlugin extends Plugin {
    @PluginMethod
    public void getReferrer(PluginCall call) {
        SharedPreferences saved = getContext().getSharedPreferences("ratpool.install-invite", Context.MODE_PRIVATE);
        if (saved.getBoolean("read", false)) {
            call.resolve(details(saved.getString("referrer", ""), saved.getLong("installed", 0)));
            return;
        }
        InstallReferrerClient client = InstallReferrerClient.newBuilder(getContext()).build();
        AtomicBoolean completed = new AtomicBoolean(false);
        Handler handler = new Handler(Looper.getMainLooper());
        Runnable timeout = () -> resolveOnce(call, client, completed, handler, null, new JSObject());
        handler.postDelayed(timeout, 3000);
        try {
            client.startConnection(new InstallReferrerStateListener() {
                @Override
                public void onInstallReferrerSetupFinished(int response) {
                    JSObject result = new JSObject();
                    try {
                        if (response == InstallReferrerClient.InstallReferrerResponse.OK && !completed.get()) {
                            ReferrerDetails info = client.getInstallReferrer();
                            String referrer = info.getInstallReferrer();
                            long installed = info.getInstallBeginTimestampSeconds();
                            if (referrer != null && referrer.length() <= 2048) {
                                saved.edit().putBoolean("read", true).putString("referrer", referrer)
                                        .putLong("installed", installed).apply();
                                result = details(referrer, installed);
                            }
                        }
                    } catch (Exception ignored) {
                        // Disconnected or unavailable; let the fallbacks run.
                    }
                    resolveOnce(call, client, completed, handler, timeout, result);
                }

                @Override
                public void onInstallReferrerServiceDisconnected() {
                    resolveOnce(call, client, completed, handler, timeout, new JSObject());
                }
            });
        } catch (RuntimeException unavailable) {
            resolveOnce(call, client, completed, handler, timeout, new JSObject());
        }
    }

    private JSObject details(String referrer, long installed) {
        JSObject result = new JSObject();
        result.put("referrer", referrer);
        result.put("installedAtSeconds", installed);
        return result;
    }

    private void resolveOnce(PluginCall call, InstallReferrerClient client, AtomicBoolean completed,
                             Handler handler, Runnable timeout, JSObject result) {
        if (!completed.compareAndSet(false, true)) return;
        if (timeout != null) handler.removeCallbacks(timeout);
        try { client.endConnection(); } catch (RuntimeException ignored) { }
        call.resolve(result);
    }
}
