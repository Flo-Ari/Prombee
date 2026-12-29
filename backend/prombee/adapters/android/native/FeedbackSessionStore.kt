package io.prombee.android

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal class FeedbackSessionStore(context: Context) {
    private val preferences = context.getSharedPreferences("prombee_feedback_sessions", Context.MODE_PRIVATE)
    private val alias = "io.prombee.android.feedback.session"
    private val transformation = "AES/GCM/NoPadding"

    private fun keyStore() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    private fun keyForWriting(): SecretKey {
        (keyStore().getKey(alias, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build())
            generateKey()
        }
    }

    fun load(origin: String): String = runCatching {
        val encoded = preferences.getString(origin, null) ?: return ""
        val (iv, sealed) = encoded.split('.', limit = 2)
        val key = keyStore().getKey(alias, null) as? SecretKey ?: return ""
        Cipher.getInstance(transformation).run {
            init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)))
            updateAAD(origin.toByteArray(Charsets.UTF_8))
            doFinal(Base64.decode(sealed, Base64.NO_WRAP)).toString(Charsets.UTF_8)
        }
    }.getOrDefault("")

    @Synchronized
    fun save(origin: String, secret: String): Boolean = runCatching {
        val cipher = Cipher.getInstance(transformation)
        cipher.init(Cipher.ENCRYPT_MODE, keyForWriting())
        cipher.updateAAD(origin.toByteArray(Charsets.UTF_8))
        val sealed = cipher.doFinal(secret.toByteArray(Charsets.UTF_8))
        val encoded = Base64.encodeToString(cipher.iv, Base64.NO_WRAP) + "." + Base64.encodeToString(sealed, Base64.NO_WRAP)
        preferences.edit().putString(origin, encoded).commit()
    }.getOrDefault(false)

    fun clear(origin: String): Boolean = runCatching {
        preferences.edit().remove(origin).commit()
    }.getOrDefault(false)
}
