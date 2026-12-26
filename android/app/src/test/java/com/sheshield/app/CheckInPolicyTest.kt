package com.sheshield.app

import com.sheshield.app.data.model.*
import com.sheshield.app.util.CheckInPolicy
import com.google.gson.Gson
import org.junit.Assert.*
import org.junit.Test

class CheckInPolicyTest {
    private val start=1700000000000L
    private val trip=ActiveTrip("walk",originLat=22.57,originLng=88.43,destinationLat=22.58,destinationLng=88.43,
        destinationLabel="End",selectedRouteId="path",state=TripState.CHECK_IN_PENDING,
        checkInId="departure-1",lastCheckInAtMs=start,checkInDeadlineMs=start+120000)

    @Test fun eachWindowHasThreePromptsWithoutExtendingDeadline(){
        for(seconds in listOf(120,300)){
            val active=trip.copy(checkInDeadlineMs=start+seconds*1000L)
            val stages=(0..seconds).map{CheckInPolicy.prompt(active,start+it*1000L)}
            assertEquals(listOf(1,2,3,0),stages.distinct())
            for(i in 1..3)assertEquals(seconds/3,stages.count{it==i})
            assertEquals(0,CheckInPolicy.prompt(active.copy(state=TripState.ACTIVE),start))
        }
        assertEquals(1,CheckInPolicy.prompt(trip.copy(checkInId="watch-1"),start+110000))
    }
    @Test fun staleActionsCannotResolveOrEscalateAnotherCheck(){
        fun pending(t:ActiveTrip?)=CheckInPolicy.pending(t,"walk","departure-1")
        assertTrue(pending(trip))
        assertFalse(pending(null))
        assertFalse(pending(trip.copy(checkInId="departure-2")))
        assertFalse(pending(trip.copy(tripId="another")))
        for(state in TripState.values().filter{it!=TripState.CHECK_IN_PENDING})assertFalse(pending(trip.copy(state=state)))
    }
    @Test fun savedContactsRemainCompatible(){
        val gson=Gson()
        val original=TrustedContact("Friend","+919000000001")
        assertNull(gson.fromJson("""{"name":"Friend","phone":"+919000000001"}""",TrustedContact::class.java).area)
        val updated=original.copy(area=ContactArea("Park",22.55,88.35))
        assertEquals(updated,gson.fromJson(gson.toJson(updated),TrustedContact::class.java))
    }
    @Test fun tenMinuteIntervalThenTwoMinutesToRespondRepeatsFromEachTap(){
        var active=trip.copy(state=TripState.ACTIVE)
        var answered=start
        for(i in 1..3){
            val event="watch-$i"
            active=CheckInPolicy.schedule(active,600,answered,event)
            assertTrue(CheckInPolicy.scheduled(active))
            assertFalse(CheckInPolicy.pending(active,"walk","watch-${i-1}"))
            assertEquals(0,CheckInPolicy.prompt(active,answered))
            assertEquals(active,CheckInPolicy.openIfDue(active,answered+599999))
            val due=answered+600000
            active=CheckInPolicy.openIfDue(active,due)
            assertTrue(CheckInPolicy.pending(active,"walk",event))
            assertEquals(due+120000,active.checkInDeadlineMs)
            assertEquals(listOf(1,2,3,0),listOf(0,40,80,120).map{CheckInPolicy.prompt(active,due+it*1000L)})
            answered=due+15000
        }
    }
    @Test fun rehearsalAndEndedJourneys(){
        val rehearsal=CheckInPolicy.schedule(trip.copy(mode="REHEARSAL"),20,start,"watch-1")
        assertEquals(start+40000,rehearsal.checkInDeadlineMs)
        val ended=rehearsal.copy(state=TripState.COMPLETED)
        assertEquals(ended,CheckInPolicy.openIfDue(ended,start+80000))
        assertThrows(IllegalArgumentException::class.java){CheckInPolicy.schedule(trip,20,start,"watch-2")}
    }
}
