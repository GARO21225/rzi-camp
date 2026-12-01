package com.roxgold.rzicamp;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Informations sur l'application installée, lues par l'interface (src/utils/pushNatif.js).
 * firebase = google-services.json présent au moment de la construction (ressource google_app_id
 * générée par le plugin Gradle google-services). Sans lui, PushNotifications.register() fait
 * planter l'application (« Default FirebaseApp is not initialized ») : l'interface ne l'appelle
 * donc que si firebase vaut true.
 */
@CapacitorPlugin(name = "Natif")
public class NatifPlugin extends Plugin {

    @PluginMethod
    public void infos(PluginCall call) {
        int id = getContext().getResources().getIdentifier("google_app_id", "string", getContext().getPackageName());
        JSObject r = new JSObject();
        r.put("firebase", id != 0);
        call.resolve(r);
    }
}
