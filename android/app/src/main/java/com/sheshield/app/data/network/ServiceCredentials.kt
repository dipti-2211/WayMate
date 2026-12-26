package com.sheshield.app.data.network

import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.sheshield.app.BuildConfig
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Each credential belongs to one service origin. No plaintext fallback. */
object ServiceCredentials {
    private const val alias = "waymate_service_v1"
    private const val refresh = "refresh_token"
    private const val session = "session_token"
    private const val code = "enrollment_code"
    private val key: SecretKey by lazy {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        store.getKey(alias, null) as? SecretKey ?: KeyGenerator.getInstance("AES", "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
            generateKey()
        }
    }
    internal fun protectedDao(raw: com.sheshield.app.data.model.TripDao): com.sheshield.app.data.model.TripDao =
        com.sheshield.app.data.model.ProtectedTripDao(raw, com.sheshield.app.data.model.LocalRecords { key })
    fun origin(p: SharedPreferences) = p.getString("backend_url", BuildConfig.BACKEND_BASE_URL).orEmpty().trimEnd('/')
    private fun encrypt(name: String, origin: String, value: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key)
        cipher.updateAAD("$origin|$name".toByteArray())
        val encrypted = cipher.doFinal(value.toByteArray())
        return Base64.encodeToString(cipher.iv + encrypted, Base64.NO_WRAP)
    }
    @Synchronized private fun read(p: SharedPreferences, name: String, expected: String): String? {
        check(name=="trusted_contacts" || origin(p) == expected) { "Service connection changed. Try again." }
        val saved = p.getString("secure_$name", null)
        if (saved == null) {
            val legacy = p.getString(name, null)?.takeIf { it.isNotBlank() } ?: return null
            val editor = p.edit().putString("secure_$name", encrypt(name, expected, legacy)).remove(name)
            if (name == session) editor.remove(code).remove("secure_$code")
            editor.apply()
            return legacy
        }
        return try {
            val bytes = Base64.decode(saved, Base64.NO_WRAP)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, bytes, 0, 12))
            cipher.updateAAD("$expected|$name".toByteArray())
            String(cipher.doFinal(bytes, 12, bytes.size - 12), Charsets.UTF_8)
        } catch (e: Exception) {
            error("Service credential unavailable. Re-enter the enrollment code in Settings.")
        }
    }
    fun circle(p: SharedPreferences) = read(p,"trusted_contacts","local-circle-v1") ?: "[]"
    @Synchronized fun saveCircle(p: SharedPreferences, value:String){
        p.edit().putString("secure_trusted_contacts",encrypt("trusted_contacts","local-circle-v1",value))
            .remove("trusted_contacts").apply()
    }
    fun token(p: SharedPreferences, expected: String) = read(p, session, expected)
    fun refreshToken(p:SharedPreferences, expected:String) = read(p,refresh,expected)
    fun enrollment(p: SharedPreferences, expected: String) = read(p, code, expected).orEmpty()

    @Synchronized fun configure(p: SharedPreferences, target: String, entered: String) {
        val changed = origin(p) != target
        if (!changed && entered.isEmpty()) return
        val edit = p.edit().putString("backend_url", target).remove(session).remove(code)
            .remove("secure_$refresh").remove("secure_$session").remove("secure_$code").remove("installation_id")
        if (entered.isNotEmpty()) edit.putString("secure_$code", encrypt(code, target, entered))
        edit.apply()
    }
    @Synchronized fun accept(p: SharedPreferences, expected: String, entered: String, token: String, id: String?, rotation: String?) {
        check(origin(p) == expected && enrollment(p, expected) == entered) { "Connection changed during enrollment." }
        saveSession(p,expected,token,id,rotation)
    }
    @Synchronized fun acceptPersonal(p:SharedPreferences, expected:String, previousId:String?, response:com.sheshield.app.data.model.SessionResponse){
        val id = requireNotNull(response.installationId)
        check(origin(p)==expected && p.getString("installation_id",null)==previousId &&
            (previousId==null || previousId==id)) { "Connection changed. Sign in again." }
        saveSession(p,expected,response.token,id,requireNotNull(response.refreshToken))
    }
    private fun saveSession(p:SharedPreferences,expected:String,token:String,id:String?,rotation:String?){
        p.edit().putString("secure_$session", encrypt(session, expected, token))
            .putString("secure_$refresh",rotation?.let{encrypt(refresh,expected,it)})
            .putString("installation_id", id).remove(session).remove(code).remove("secure_$code").apply()
    }

    @Synchronized fun rotate(p:SharedPreferences, expected:String, previous:String, response:com.sheshield.app.data.model.SessionResponse){
        check(token(p,expected)==previous && response.installationId==p.getString("installation_id",null))
        accept(p,expected,"",response.token,response.installationId,requireNotNull(response.refreshToken))
    }
    @Synchronized fun clear(p:SharedPreferences){
        p.edit().remove(session).remove(code).remove("secure_$session").remove("secure_$code")
            .remove("secure_$refresh").remove("installation_id").apply()
    }
}
