package io.github.yellomush.ytremote

import org.json.JSONObject
import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.SecureRandom
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECFieldFp
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/** What a phone keeps after pairing. The key itself is never sent. */
data class Creds(val device: String, val key: String)

/**
 * Gets this phone let in by the laptop, with the key from an earlier pairing or with the PIN.
 * The laptop's half is server/pairing.js. Feed it every message until [result] is set.
 */
class Entrance(private val creds: Creds?, private val pin: String?, private val label: String) {
    sealed interface Result
    data class In(val creds: Creds, val auth: JSONObject) : Result
    data class Refused(val reason: String, val stranger: Boolean = false) : Result

    var result: Result? = null; private set
    private var greeted = false
    private var mine: ECPrivateKey? = null
    private var myPub = ""
    private var key: ByteArray? = null
    private var proof: String? = null

    /** Returns what to answer, if anything. */
    fun next(m: JSONObject): JSONObject? {
        when (m.optString("type")) {
            "hi" -> {
                greeted = true
                if (creds != null) {
                    val k = creds.key.unhex()
                    val nonce = ByteArray(16).also { SecureRandom().nextBytes(it) }.hex()
                    val about = "\n${m.optString("nonce")}\n$nonce"
                    proof = sign(k, "laptop login$about")
                    return JSONObject().put("type", "login").put("device", creds.device).put("nonce", nonce)
                        .put("mac", sign(k, "phone login$about"))
                }
                val pair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
                mine = pair.private as ECPrivateKey
                myPub = (pair.public as ECPublicKey).w.let { "04" + it.affineX.hex() + it.affineY.hex() }
                return JSONObject().put("type", "pair").put("pub", myPub).put("label", label)
            }
            "pub" -> {
                val theirs = m.optString("pub")
                val k = try {
                    hmac(shared(mine ?: return null, theirs), "yt-remote pair\n$myPub\n$theirs")
                } catch (_: Exception) {
                    result = Refused("Pairing failed. Try again.")
                    return null
                }
                key = k
                proof = sign(k, "laptop\n$pin")
                return JSONObject().put("type", "code").put("mac", sign(k, "phone\n$pin"))
            }
            "auth" -> result = when {
                !greeted -> Refused("The laptop has an older YT Remote. Update it, then try again.")
                !m.optBoolean("ok") -> Refused(m.optString("reason", "Not allowed"))
                proof == null || m.optString("proof") != proof -> Refused("That laptop couldn't prove it's yours.", stranger = true)
                else -> In(creds ?: Creds(m.optString("device"), key!!.hex()), m)
            }
        }
        return null
    }

    private companion object {
        fun ByteArray.hex() = joinToString("") { "%02x".format(it) }
        fun BigInteger.hex() = toString(16).padStart(64, '0')
        fun String.unhex() = chunked(2).map { it.toInt(16).toByte() }.toByteArray()
        fun hmac(key: ByteArray, text: String): ByteArray =
            Mac.getInstance("HmacSHA256").run { init(SecretKeySpec(key, "HmacSHA256")); doFinal(text.toByteArray()) }
        fun sign(key: ByteArray, text: String) = hmac(key, text).hex()

        fun shared(mine: ECPrivateKey, pub: String): ByteArray {
            require(Regex("04[0-9a-f]{128}").matches(pub))
            val x = BigInteger(pub.substring(2, 66), 16)
            val y = BigInteger(pub.substring(66), 16)
            val curve = mine.params.curve
            val p = (curve.field as ECFieldFp).p
            require(x < p && y < p && y * y % p == (x * x * x + curve.a * x + curve.b).mod(p)) // a real point on the curve
            val theirs = KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(ECPoint(x, y), mine.params))
            return KeyAgreement.getInstance("ECDH").run { init(mine); doPhase(theirs, true); generateSecret() }
        }
    }
}
