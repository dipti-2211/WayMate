package com.sheshield.app.util

import com.sheshield.app.data.model.ActiveTrip
import com.sheshield.app.data.model.TripState

object CheckInPolicy {
    fun scheduled(trip:ActiveTrip) = trip.state==TripState.ACTIVE && trip.repeatSeconds>0 && trip.checkInDeadlineMs>0

    fun schedule(trip:ActiveTrip, seconds:Int, start:Long, eventId:String):ActiveTrip {
        require(seconds in listOf(120,300,600) || (trip.isRehearsal && seconds==20))
        val due=start+seconds*1000L
        return trip.copy(state=TripState.ACTIVE,repeatSeconds=seconds,checkInId=eventId,lastCheckInAtMs=due,
            checkInDeadlineMs=due+(if(trip.isRehearsal)20000 else 120000),syncStatus=if(trip.isRehearsal)"SYNCED" else "PENDING")
    }

    fun openIfDue(trip:ActiveTrip, now:Long):ActiveTrip =
        if(scheduled(trip) && now>=trip.lastCheckInAtMs)trip.copy(state=TripState.CHECK_IN_PENDING) else trip

    fun pending(trip:ActiveTrip?, tripId:String, eventId:String) =
        trip?.tripId == tripId && trip.checkInId == eventId && eventId.isNotBlank() &&
            trip.state == TripState.CHECK_IN_PENDING && trip.checkInDeadlineMs > 0

    // Three prompts, one fixed deadline. Recover the current prompt after a service restart.
    fun prompt(trip:ActiveTrip, now:Long):Int {
        if (trip.state != TripState.CHECK_IN_PENDING || now >= trip.checkInDeadlineMs) return 0
        if (trip.repeatSeconds==0 && !trip.checkInId.startsWith("departure-")) return 1
        val duration = trip.checkInDeadlineMs - trip.lastCheckInAtMs
        if (duration <= 0 || trip.lastCheckInAtMs <= 0) return 1
        val elapsed = (now - trip.lastCheckInAtMs).coerceAtLeast(0)
        return 1 + (3 * elapsed / duration).toInt()
    }
}
