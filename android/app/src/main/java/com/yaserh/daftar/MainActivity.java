package com.yaserh.daftar;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DaftarNativePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
