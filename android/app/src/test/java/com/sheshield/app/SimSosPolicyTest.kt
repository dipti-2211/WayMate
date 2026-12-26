package com.sheshield.app

import com.sheshield.app.util.SimSosPolicy
import com.sheshield.app.data.model.ActiveTrip
import com.sheshield.app.data.model.TripState
import org.junit.Assert.*
import org.junit.Test

class SimSosPolicyTest {
    private val first = "+12025550101"
    private val second = "+12025550102"
    private fun allowed(build:String="smsReview", enabled:Boolean=true, mode:String="LIVE",
                        cancelled:Boolean=false,status:String="PENDING") =
        SimSosPolicy.recipients(build,enabled,mode,cancelled,status,
            listOf(first,second,first,"112","invalid"),listOf(first,"112","invalid"))

    @Test fun scopedToOptedInBuilds(){
        assertEquals(listOf(first),allowed())
        assertEquals(listOf(first),allowed(build="debug"))
        assertTrue(allowed(build="release").isEmpty())
        assertTrue(allowed(enabled=false).isEmpty())
        assertNotEquals(SimSosPolicy.setting("debug"),SimSosPolicy.setting("smsReview"))
    }
    @Test fun rejectsUnsafeStates(){
        for(mode in listOf("REHEARSAL","", "unknown"))assertTrue(allowed(mode=mode).isEmpty())
        assertTrue(allowed(cancelled=true).isEmpty())
        for(status in listOf("ACKNOWLEDGED","CANCELLED","EXPIRED","unknown"))assertTrue(allowed(status=status).isEmpty())
    }
    @Test fun capsCircleListAndRemovesDuplicates(){
        val phones=(0..14).map{"+120255501${it.toString().padStart(2,'0')}"}
        assertEquals(phones.take(10),SimSosPolicy.recipients("smsReview",true,"LIVE",false,"PENDING",phones+phones,phones))
    }
    @Test fun shortGenericMessageContainsNoCoordinatesOrLinks(){
        assertTrue(SimSosPolicy.message.length<=160)
        assertFalse(SimSosPolicy.message.any{it.isDigit()})
        assertFalse(SimSosPolicy.message.contains("http"))
    }
    @Test fun serverTimeoutMustMatchAnUnansweredDeviceWatch(){
        val trip=ActiveTrip("trip",originLat=22.5,originLng=88.3,destinationLat=22.6,destinationLng=88.4,
            destinationLabel="End",selectedRouteId="a",mode="LIVE",state=TripState.CHECK_IN_PENDING,
            checkInId="watch-1",checkInDeadlineMs=1_000_000L)
        fun accepts(t:ActiveTrip=trip,channel:String?="device",id:String?="watch-1",now:Long=1_000_000L)=
            SimSosPolicy.acceptRemoteTimeout(t,channel,id,now)
        assertTrue(accepts())
        assertTrue(accepts(trip.copy(state=TripState.ACTIVE,repeatSeconds=120)))
        for(channel in listOf(null,"sms","voice","unknown"))assertFalse(accepts(channel=channel))
        for(id in listOf(null,"","watch-0"))assertFalse(accepts(id=id))
        assertFalse(accepts(now=999_999L))
        assertFalse(accepts(now=1_300_001L))
        assertFalse(accepts(trip.copy(sosId="handled")))
        assertFalse(accepts(trip.copy(state=TripState.ACTIVE)))
        assertFalse(accepts(trip.copy(state=TripState.CANCELLED)))
        assertFalse(accepts(trip.copy(mode="REHEARSAL")))
    }
    @Test fun deviceOnlyStillRequiresOptInAndEligibleBuild(){
        assertEquals(listOf(first),allowed(status="DEVICE_ONLY"))
        assertEquals(listOf(first),allowed(build="debug",status="DEVICE_ONLY"))
        assertTrue(allowed(build="release",status="DEVICE_ONLY").isEmpty())
        assertTrue(allowed(enabled=false,status="DEVICE_ONLY").isEmpty())
        assertTrue(SimSosPolicy.message.all{it.code in 32..126})
    }
}
