package com.chypher.dispo;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Must be registered before super.onCreate() so the bridge sees it.
        registerPlugin(InAppNavigationPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
