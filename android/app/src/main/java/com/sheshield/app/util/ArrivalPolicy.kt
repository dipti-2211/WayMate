package com.sheshield.app.util

import com.sheshield.app.data.model.ActiveTrip
import com.sheshield.app.data.model.TripState

enum class ArrivalChannel { PRACTICE, SIM, CLOUD }

/** The finish dialog and repository both check eligibility. A changed channel needs new consent. */
object ArrivalPolicy {
    fun channel(trip:ActiveTrip,enabled:Boolean,hasContacts:Boolean,deviceSms:Boolean):ArrivalChannel? = when {
        !enabled || trip.isEnded || trip.state==TripState.SOS_ACTIVE || trip.sosId.isNotBlank() -> null
        trip.isRehearsal -> ArrivalChannel.PRACTICE
        !hasContacts -> null
        deviceSms -> ArrivalChannel.SIM
        else -> ArrivalChannel.CLOUD
    }
}
