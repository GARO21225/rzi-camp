package com.roxgold.rzicamp;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.speech.tts.TextToSpeech;

import java.util.Locale;

import androidx.core.app.NotificationManagerCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Module local lu par l'interface (src/utils/pushNatif.js, src/utils/reglagesNotif.js).
 *
 * infos() : firebase = google-services.json présent au moment de la construction (ressource
 * google_app_id générée par le plugin Gradle google-services). Sans lui, PushNotifications.register()
 * fait planter l'application : l'interface ne l'appelle donc que si firebase vaut true.
 *
 * etatNotifications() / ouvrir*() (02/12/2026) : bannière, son et vibration dépendent des RÉGLAGES DU
 * TÉLÉPHONE (Xiaomi désactive les « notifications flottantes » des applis hors Play Store, mode
 * « Ne pas déranger »…). L'appli les contrôle et ouvre directement la bonne page des Paramètres.
 */
@CapacitorPlugin(name = "Natif")
public class NatifPlugin extends Plugin {

    // Synthèse vocale (07/12/2026, guidage SOS) : la WebView Android n'a pas speechSynthesis.
    // Moteur de synthèse du téléphone, en français ; une phrase remplace la précédente.
    private TextToSpeech voix;
    private boolean voixPrete = false;
    private String phraseEnAttente = null;

    private void dire(String texte) {
        voix.speak(texte, TextToSpeech.QUEUE_FLUSH, null, "sitelife");
    }

    @PluginMethod
    public void parler(PluginCall call) {
        String texte = call.getString("texte", "");
        if (texte == null || texte.isEmpty()) { call.resolve(); return; }
        if (voix == null) {
            phraseEnAttente = texte;
            voix = new TextToSpeech(getContext(), statut -> {
                voixPrete = statut == TextToSpeech.SUCCESS;
                if (!voixPrete) return;
                int r = voix.setLanguage(Locale.FRANCE);
                if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) voix.setLanguage(Locale.FRENCH);
                if (phraseEnAttente != null) { dire(phraseEnAttente); phraseEnAttente = null; }
            });
        } else if (voixPrete) {
            dire(texte);
        } else {
            phraseEnAttente = texte;
        }
        call.resolve();
    }

    @PluginMethod
    public void taire(PluginCall call) {
        if (voix != null && voixPrete) voix.stop();
        phraseEnAttente = null;
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        if (voix != null) { voix.shutdown(); voix = null; voixPrete = false; }
    }

    @PluginMethod
    public void infos(PluginCall call) {
        int id = getContext().getResources().getIdentifier("google_app_id", "string", getContext().getPackageName());
        JSObject r = new JSObject();
        r.put("firebase", id != 0);
        r.put("reglages", true);   // cette APK sait contrôler / ouvrir les réglages de notification
        r.put("voix", true);       // cette APK sait parler (guidage SOS, 07/12/2026)
        r.put("magasin", BuildConfig.PLAY_STORE ? "play" : "direct");   // d'où vient cette appli (25/12/2026)
        call.resolve(r);
    }

    @PluginMethod
    public void etatNotifications(PluginCall call) {
        Context ctx = getContext();
        JSObject r = new JSObject();
        r.put("activees", NotificationManagerCompat.from(ctx).areNotificationsEnabled());
        r.put("fabricant", Build.MANUFACTURER);
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            r.put("ne_pas_deranger", nm.getCurrentInterruptionFilter() > NotificationManager.INTERRUPTION_FILTER_ALL);
            if (Build.VERSION.SDK_INT >= 26) {
                JSObject canaux = new JSObject();
                for (String id : new String[]{"sitelife_alertes", "sitelife_infos"}) {
                    NotificationChannel c = nm.getNotificationChannel(id);
                    if (c == null) continue;
                    JSObject o = new JSObject();
                    o.put("importance", c.getImportance());   // 4-5 = bannière ; 3 = son sans bannière ; 0-2 = silencieux
                    o.put("son", c.getSound() != null);
                    o.put("vibration", c.shouldVibrate());
                    canaux.put(id, o);
                }
                r.put("canaux", canaux);
            }
        }
        call.resolve(r);
    }

    private boolean lancer(Intent i) {
        try {
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private Intent detailsAppli() {
        return new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName()));
    }

    /** Réglages de notification de l'appli, ou d'un canal précis (canal = "sitelife_alertes"…). */
    @PluginMethod
    public void ouvrirReglagesNotifications(PluginCall call) {
        String pkg = getContext().getPackageName();
        String canal = call.getString("canal");
        boolean ok = false;
        if (Build.VERSION.SDK_INT >= 26 && canal != null) {
            ok = lancer(new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, pkg).putExtra(Settings.EXTRA_CHANNEL_ID, canal));
        }
        if (!ok && Build.VERSION.SDK_INT >= 26) {
            ok = lancer(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, pkg));
        }
        if (!ok) ok = lancer(detailsAppli());
        JSObject r = new JSObject();
        r.put("ok", ok);
        call.resolve(r);
    }

    /** Xiaomi / Oppo / Vivo / Huawei : « Démarrage automatique » (sinon rien n'arrive appli fermée). */
    @PluginMethod
    public void ouvrirDemarrageAuto(PluginCall call) {
        String[][] cibles = {
            {"com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"},
            {"com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"},
            {"com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"},
            {"com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"},
        };
        boolean ok = false;
        for (String[] c : cibles) {
            if (lancer(new Intent().setComponent(new ComponentName(c[0], c[1])))) { ok = true; break; }
        }
        if (!ok) ok = lancer(detailsAppli());
        JSObject r = new JSObject();
        r.put("ok", ok);
        call.resolve(r);
    }

    /** Économie de batterie : « Pas de restrictions » pour recevoir les notifications sans délai. */
    @PluginMethod
    public void ouvrirBatterie(PluginCall call) {
        boolean ok = lancer(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
        if (!ok) ok = lancer(detailsAppli());
        JSObject r = new JSObject();
        r.put("ok", ok);
        call.resolve(r);
    }
}
