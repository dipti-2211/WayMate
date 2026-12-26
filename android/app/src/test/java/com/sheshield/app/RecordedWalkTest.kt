package com.sheshield.app

import com.google.gson.Gson
import com.sheshield.app.data.model.TripPlan
import com.sheshield.app.data.model.withDemoLimit
import org.junit.Assert.*
import org.junit.Test
import java.io.File

class RecordedWalkTest {
    private val plan=Gson().fromJson(File("src/main/assets/rehearsal_plan.json").readText(),TripPlan::class.java)

    @Test fun demoChoicesStayInsideTimeBudgetAndKeepPracticeAlerts() {
        assertEquals("REHEARSAL",plan.mode)
        assertEquals(3,plan.routes.size)
        for((limit,id) in listOf(0 to "route-1",5 to "route-0",10 to "route-2")){
            val walk=plan.withDemoLimit(limit)
            val first=walk.routes.first()
            assertEquals(id,first.routeId)
            assertTrue(first.extraMinutes<=limit)
            assertTrue(first.segments.any{it.level=="HIGH"})
            assertEquals(1,walk.routes.count{it.label=="Demo choice"})
            assertTrue(walk.routes.all{it.isDemoData && it.preview==null})
        }
    }
    @Test fun demoWeightsNeverApplyToCustomOrLiveWalks() {
        assertThrows(IllegalArgumentException::class.java){plan.copy(mode="LIVE").withDemoLimit(5)}
        assertThrows(IllegalArgumentException::class.java){plan.copy(routes=plan.routes.map{it.copy(isDemoData=false)}).withDemoLimit(5)}
    }
}
