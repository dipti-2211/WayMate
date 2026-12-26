package com.sheshield.app.data.model

import com.google.gson.Gson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.withContext
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Room v3 stays readable. Only identifiers, queue metadata and lifecycle indexes need SQL access. */
internal class LocalRecords(private val key: () -> SecretKey) {
    private val gson = Gson()
    private val prefix = "wm1:"
    fun seal(context: String, value: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        cipher.updateAAD(context.toByteArray())
        check(cipher.iv.size == 12)
        return prefix + Base64.getEncoder().encodeToString(cipher.iv + cipher.doFinal(value.toByteArray()))
    }

    fun open(context: String, value: String): String {
        if (!value.startsWith(prefix)) return value
        val bytes = Base64.getDecoder().decode(value.removePrefix(prefix))
        require(bytes.size >= 28)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, 12))
        cipher.updateAAD(context.toByteArray())
        return String(cipher.doFinal(bytes, 12, bytes.size - 12), Charsets.UTF_8)
    }

    private fun context(t: ActiveTrip) = "trip|${t.tripId}|${t.state}|${t.startedAtMs}"
    fun encode(t: ActiveTrip) = ActiveTrip(
        tripId = t.tripId, state = t.state, startedAtMs = t.startedAtMs,
        originLat = 0.0, originLng = 0.0, destinationLat = 0.0, destinationLng = 0.0,
        destinationLabel = "", selectedRouteId = "", routeJson = seal(context(t), gson.toJson(t))
    )

    fun decode(t: ActiveTrip): ActiveTrip {
        if (!t.routeJson.startsWith(prefix)) return t
        return gson.fromJson(open(context(t), t.routeJson), ActiveTrip::class.java)
    }
}

internal class ProtectedTripDao(private val raw: TripDao, private val records: LocalRecords) : TripDao by raw {
    override fun observeActiveTrip() = raw.observeActiveTrip().map { it?.let(records::decode) }.flowOn(Dispatchers.IO)
    override fun observeHistory() = raw.observeHistory().map { rows -> rows.map(records::decode) }.flowOn(Dispatchers.IO)
    override suspend fun getActiveTrip() = withContext(Dispatchers.IO) { raw.getActiveTrip()?.let(records::decode) }
    override suspend fun getTripById(id: String) = withContext(Dispatchers.IO) { raw.getTripById(id)?.let(records::decode) }
    override suspend fun upsert(trip: ActiveTrip) = withContext(Dispatchers.IO) { raw.upsert(records.encode(trip)) }
    override suspend fun savePlan(plan: SavedPlan) = withContext(Dispatchers.IO) {
        raw.savePlan(plan.copy(json = records.seal("plan|${plan.id}", plan.json)))
    }
    override suspend fun getPlan() = withContext(Dispatchers.IO) {
        raw.getPlan()?.let { it.copy(json = records.open("plan|${it.id}", it.json)) }
    }
    private fun context(e: OutboxEvent) = "outbox|${e.id}|${e.tripId}|${e.path}|${e.createdAtMs}|${e.expiresAtMs}"
    override suspend fun enqueue(event: OutboxEvent) = withContext(Dispatchers.IO) {
        raw.enqueue(event.copy(payload = records.seal(context(event), event.payload)))
    }
    override suspend fun queued() = withContext(Dispatchers.IO) {
        raw.queued().map { it.copy(payload = records.open(context(it), it.payload)) }
    }
    private fun decode(i: SavedIncident) = i.copy(json = records.open("incident|${i.id}", i.json))
    override suspend fun saveIncident(incident: SavedIncident) = withContext(Dispatchers.IO) {
        raw.saveIncident(incident.copy(json = records.seal("incident|${incident.id}", incident.json)))
    }
    override suspend fun incidents() = withContext(Dispatchers.IO) { raw.incidents().map(::decode) }
    override suspend fun getIncident(id: String) = withContext(Dispatchers.IO) { raw.getIncident(id)?.let(::decode) }
}
