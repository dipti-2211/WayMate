package com.sheshield.app

import com.google.gson.Gson
import com.sheshield.app.data.model.TripPlan
import com.sheshield.app.data.model.checkedWalkingDistance
import org.junit.Assert.*
import org.junit.Test
import java.io.File

class WalkingConnectionTest {
    private val demo=Gson().fromJson(File("src/main/assets/rehearsal_plan.json").readText(),TripPlan::class.java)
    private val live=demo.copy(mode="LIVE",routes=demo.routes.map{it.copy(isDemoData=false)})

    @Test fun validRouteReportsShortestDistance(){
        assertEquals(523,live.copy(routes=listOf(live.routes.first().copy(distanceMeters=911.0),
            live.routes.last().copy(distanceMeters=522.8))).checkedWalkingDistance())
    }

    @Test fun rejectRecordedMissingAndMalformedRoutes(){
        val route=live.routes.first()
        for(plan in listOf(demo,demo.copy(mode="LIVE"),live.copy(routes=emptyList()),
            live.copy(routes=listOf(route.copy(geometry=route.geometry.take(2)))),
            live.copy(routes=listOf(route.copy(geometry=List(3){listOf(88.0,200.0)}))),
            live.copy(routes=listOf(route.copy(distanceMeters=Double.NaN))))) {
            assertThrows(IllegalStateException::class.java){plan.checkedWalkingDistance()}
        }
    }
}
