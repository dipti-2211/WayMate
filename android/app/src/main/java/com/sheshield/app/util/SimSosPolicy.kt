package com.sheshield.app.util

import com.sheshield.app.data.model.ActiveTrip
import com.sheshield.app.data.model.TripState

/** A device text can outlive both the invitation and the installation. */
object SimSosPolicy {
    const val message = "WayMate SOS: I may need help. Please call me now. If you have my verified journey open, check it for updates."
    private val international = Regex("\\+[1-9][0-9]{7,14}")

    fun supported(build: String) = build == "debug" || build == "smsReview"

    // A debug install must not silently opt a review install into automatic messages.
    fun setting(build: String) = if (build == "debug") "device_sms" else "sim_sos_opt_in"

    // Legacy services have no channel marker and may already be texting.
    fun deviceOwnsTrip(channel:String?) = channel=="device"

    fun recentDeadline(deadline:Long,now:Long) =
        deadline>0 && now>=deadline && now-deadline<=300_000L

    fun acceptRemoteTimeout(local:ActiveTrip,channel:String?,event:String?,now:Long):Boolean {
        if(!deviceOwnsTrip(channel) || local.mode!="LIVE" || !local.sosId.isNullOrBlank() ||
            event.isNullOrBlank() || event!=local.checkInId || !recentDeadline(local.checkInDeadlineMs,now))return false
        return local.state==TripState.CHECK_IN_PENDING || CheckInPolicy.scheduled(local)
    }

    fun recipients(build: String, enabled: Boolean, mode: String, cancelled: Boolean,
                   status: String, incident: List<String>, circle: List<String>): List<String> {
        if (!supported(build) || !enabled || mode != "LIVE" || cancelled ||
            status !in setOf("PENDING","DEVICE_ONLY")) return emptyList()
        return incident.distinct().filter { it in circle && international.matches(it) }.take(10)
    }
}
