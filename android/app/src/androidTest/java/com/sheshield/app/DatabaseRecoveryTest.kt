package com.sheshield.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.room.Room
import com.sheshield.app.data.model.*
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class DatabaseRecoveryTest {
    @Test fun versionOneMigrationPreservesJourneyContactsAndDeadline()=runBlocking {
        val context=InstrumentationRegistry.getInstrumentation().targetContext
        val name="migration-verification.db"
        context.deleteDatabase(name)
        context.openOrCreateDatabase(name,0,null).use{db->
            db.execSQL("CREATE TABLE active_trip (tripId TEXT NOT NULL PRIMARY KEY,sessionToken TEXT NOT NULL,originLat REAL NOT NULL,originLng REAL NOT NULL,destinationLat REAL NOT NULL,destinationLng REAL NOT NULL,destinationLabel TEXT NOT NULL,selectedRouteId TEXT NOT NULL,state TEXT NOT NULL,startedAtMs INTEGER NOT NULL,lastLatitude REAL NOT NULL,lastLongitude REAL NOT NULL,lastUpdateMs INTEGER NOT NULL,checkInDeadlineMs INTEGER NOT NULL,trustedContacts TEXT NOT NULL)")
            db.execSQL("INSERT INTO active_trip VALUES ('legacy','','22.56','88.35','22.54','88.34','Victoria Memorial','old-route','CHECK_IN_PENDING',1,22.56,88.35,2,987654321,'[]')")
            db.version=1
        }
        val db=Room.databaseBuilder(context,AppDatabase::class.java,name).addMigrations(AppDatabase.migration,AppDatabase.repeatMigration).build()
        try{val trip=db.tripDao().getActiveTrip()!!;assertEquals("legacy",trip.tripId);assertEquals(987654321L,trip.checkInDeadlineMs);assertEquals("[]",trip.trustedContacts);assertEquals(TripState.CHECK_IN_PENDING,trip.state);assertEquals("",trip.routeJson)
            assertEquals(0,trip.repeatSeconds)
            db.tripDao().upsert(trip.copy(repeatSeconds=600))
            db.tripDao().enqueue(OutboxEvent("pending","legacy","v1/trips/legacy/end","{}"));assertEquals(1,db.tripDao().queued().size)
        }finally{db.close()}
        val restored=Room.databaseBuilder(context,AppDatabase::class.java,name).addMigrations(AppDatabase.migration,AppDatabase.repeatMigration).build()
        try{assertEquals("pending",restored.tripDao().queued().single().id);assertEquals("legacy",restored.tripDao().getActiveTrip()!!.tripId);assertEquals(600,restored.tripDao().getActiveTrip()!!.repeatSeconds)}finally{restored.close();context.deleteDatabase(name)}
    }

    @Test fun protectedSnapshotsUseTheDeviceKeystore() = runBlocking {
        val context=InstrumentationRegistry.getInstrumentation().targetContext
        val db=Room.inMemoryDatabaseBuilder(context,AppDatabase::class.java).build()
        try {
            val raw=db.tripDao()
            val dao=com.sheshield.app.data.network.ServiceCredentials.protectedDao(raw)
            val trip=ActiveTrip(tripId="test",originLat=22.5,originLng=88.4,
                destinationLat=22.6,destinationLng=88.3,destinationLabel="Synthetic library",
                selectedRouteId="walk",trustedContacts="private-test-contact")
            raw.upsert(trip)
            assertEquals(trip,dao.getActiveTrip())
            dao.upsert(trip)
            assertEquals("",raw.getActiveTrip()!!.destinationLabel)
            assertFalse(raw.getActiveTrip().toString().contains("private-test-contact"))
            dao.savePlan(SavedPlan(json="synthetic-plan"))
            dao.enqueue(OutboxEvent("test-event","test","v1/sos","synthetic-payload"))
            dao.saveIncident(SavedIncident("alert","synthetic-alert"))
            assertFalse(raw.getPlan()!!.json.contains("synthetic-plan"))
            assertFalse(raw.queued().single().payload.contains("synthetic-payload"))
            assertFalse(raw.incidents().single().json.contains("synthetic-alert"))
            val reopened=com.sheshield.app.data.network.ServiceCredentials.protectedDao(raw)
            assertEquals(trip,reopened.getTripById("test"))
            assertEquals("synthetic-plan",reopened.getPlan()!!.json)
            assertEquals("synthetic-payload",reopened.queued().single().payload)
            assertEquals("synthetic-alert",reopened.getIncident("alert")!!.json)
        } finally { db.close() }
    }
}
