package com.sheshield.app

import com.sheshield.app.data.model.*
import com.sheshield.app.util.*
import org.junit.Assert.*
import org.junit.Test

class SafetyToolsTest {
    @Test fun arrivalIsOptInAndNeverUsesTwoChannelsOrTextsFromPractice(){
        val t=ActiveTrip("a",originLat=22.5,originLng=88.3,destinationLat=22.6,destinationLng=88.4,destinationLabel="B",selectedRouteId="1")
        assertNull(ArrivalPolicy.channel(t,false,true,true))
        assertNull(ArrivalPolicy.channel(t,true,false,true))
        assertEquals(ArrivalChannel.SIM,ArrivalPolicy.channel(t,true,true,true))
        assertEquals(ArrivalChannel.CLOUD,ArrivalPolicy.channel(t,true,true,false))
        assertEquals(ArrivalChannel.PRACTICE,ArrivalPolicy.channel(t.copy(mode="REHEARSAL"),true,true,true))
        for(state in listOf(TripState.CANCELLED,TripState.COMPLETED,TripState.SOS_ACTIVE))
            assertNull(ArrivalPolicy.channel(t.copy(state=state),true,true,true))
        assertNull(ArrivalPolicy.channel(t.copy(sosId="alert"),true,true,false))
    }
    @Test fun rejectsSustainedPeaksWalkingAndWidelySpacedImpacts(){
        val d=ShakeDetector()
        for(i in 1L..100L)assertFalse(d.sample(i*50,0f,0f,if(i<40)13f else 30f))
        for(i in 6L..10L){
            assertFalse(d.sample(i*1000-50,0f,0f,9f))
            assertFalse(d.sample(i*1000,28f,0f,0f))
        }
    }
    @Test fun distinctPeaksFireOnceThenCoolDown(){
        val detector=ShakeDetector()
        fun peak(ms:Long):Boolean{
            detector.sample(ms-50,0f,0f,9f)
            return detector.sample(ms,0f,-29f,0f)
        }
        assertFalse(peak(100));assertFalse(peak(350));assertTrue(peak(700))
        assertFalse(peak(1100));assertFalse(peak(1400));assertFalse(peak(1800))
        assertFalse(peak(32000));assertFalse(peak(32300));assertTrue(peak(32600))
    }
    @Test fun nearbyDirectoryUsesFreshGpsAndOrdersByDistance(){
        val now=1_800_000_000_000L
        val here=LocationFix(22.5641,88.351,8f,now)
        val list=HelpDirectory.nearest(here,now)
        assertTrue(list.first().first.name.contains("New Market"))
        assertTrue(list.zipWithNext().all{it.first.second<=it.second.second})
        assertEquals(HelpKind.values().toSet(),list.map{it.first.kind}.toSet())
        assertTrue(list.all{it.second<=5000&&it.first.source.startsWith("https://")})
        assertTrue(HelpDirectory.nearest(here.copy(latitude=0.0),now).isEmpty())
        assertTrue(HelpDirectory.nearest(here.copy(accuracy=150f),now).isEmpty())
        assertTrue(HelpDirectory.nearest(here,now+61000).isEmpty())
    }
}
