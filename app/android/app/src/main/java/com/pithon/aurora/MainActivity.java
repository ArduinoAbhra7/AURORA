package com.pithon.aurora;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;
import androidx.annotation.NonNull;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private ConnectivityManager connectivityManager;
    private ConnectivityManager.NetworkCallback wifiNetworkCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(RoverWifiPlugin.class);
        registerPlugin(SosCallPlugin.class);
        super.onCreate(savedInstanceState);

        // Keep screen on during competition runs
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        // Full-screen immersive sticky mode
        enableImmersive();

        // Bypass Android's "No Internet" Wi-Fi trap when connected to ESP32 SoftAP (192.168.4.1)
        bindToLocalWifiNetwork();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            enableImmersive();
        }
    }

    @Override
    public void onDestroy() {
        unbindLocalWifiNetwork();
        super.onDestroy();
    }

    private void bindToLocalWifiNetwork() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            return;
        }
        connectivityManager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (connectivityManager == null) {
            return;
        }

        // Request TRANSPORT_WIFI without NET_CAPABILITY_INTERNET so no-internet APs are bound
        NetworkRequest request = new NetworkRequest.Builder()
                .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
                .build();

        wifiNetworkCallback = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(@NonNull Network network) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && connectivityManager != null) {
                    connectivityManager.bindProcessToNetwork(network);
                }
            }

            @Override
            public void onLost(@NonNull Network network) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && connectivityManager != null) {
                    connectivityManager.bindProcessToNetwork(null);
                }
            }
        };

        try {
            connectivityManager.registerNetworkCallback(request, wifiNetworkCallback);
        } catch (Exception ignored) {
            // Best-effort network binding
        }
    }

    private void unbindLocalWifiNetwork() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && connectivityManager != null) {
            try {
                if (wifiNetworkCallback != null) {
                    connectivityManager.unregisterNetworkCallback(wifiNetworkCallback);
                }
                connectivityManager.bindProcessToNetwork(null);
            } catch (Exception ignored) {
                // Best-effort cleanup
            }
        }
    }

    private void enableImmersive() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowInsetsControllerCompat controller =
                WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (controller != null) {
            controller.hide(WindowInsetsCompat.Type.systemBars());
            controller.setSystemBarsBehavior(
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        }
    }
}
