package com.miditodlc.practica;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.net.Uri;
import android.os.Binder;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;

/**
 * Por aquí entra un paquete .mtd desde el PC: «adb exec-in content write --uri content://com.miditodlc.practica.inbox/x.mtd».
 * Queda en la memoria interna de la app; la carpeta Android/data no sirve porque Android a veces le niega a la propia
 * app el acceso cuando adb escribió en ella. Solo se acepta lo que llega por adb (usuario shell), no de otras apps.
 */
public class InboxProvider extends ContentProvider {
    private static final int SHELL_UID = 2000;
    private static final int ROOT_UID = 0;

    static File inbox(android.content.Context context) {
        File dir = new File(context.getFilesDir(), "inbox");
        dir.mkdirs();
        return dir;
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        int caller = Binder.getCallingUid();
        if (caller != SHELL_UID && caller != ROOT_UID) throw new SecurityException("Solo por adb");
        if (!mode.contains("w")) throw new FileNotFoundException("Solo escritura");
        String name = uri.getLastPathSegment();
        if (name == null || !name.matches("[A-Za-z0-9_-]{1,80}\\.mtd")) throw new FileNotFoundException("Nombre inválido");
        File dir = inbox(getContext());
        File part = new File(dir, name + ".part");
        File done = new File(dir, name);
        try {
            // Se escribe con otro nombre y se renombra al cerrar: la app nunca abre un paquete a medio llegar
            return ParcelFileDescriptor.open(part,
                ParcelFileDescriptor.MODE_WRITE_ONLY | ParcelFileDescriptor.MODE_CREATE | ParcelFileDescriptor.MODE_TRUNCATE,
                new Handler(Looper.getMainLooper()),
                error -> {
                    if (error == null && part.renameTo(done)) MainActivity.inboxChanged();
                    else part.delete();
                });
        } catch (IOException e) {
            throw new FileNotFoundException(e.getMessage());
        }
    }

    @Override public String getType(Uri uri) { return "application/octet-stream"; }
    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] args, String sort) { return null; }
    @Override public Uri insert(Uri uri, ContentValues values) { return null; }
    @Override public int delete(Uri uri, String selection, String[] args) { return 0; }
    @Override public int update(Uri uri, ContentValues values, String selection, String[] args) { return 0; }
}
