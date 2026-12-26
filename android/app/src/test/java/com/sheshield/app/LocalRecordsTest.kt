package com.sheshield.app

import com.sheshield.app.data.model.ActiveTrip
import com.sheshield.app.data.model.LocalRecords
import com.sheshield.app.data.model.TripState
import org.junit.Assert.*
import org.junit.Test
import javax.crypto.KeyGenerator

class LocalRecordsTest {
    private val key = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
    private val records = LocalRecords { key }

    @Test fun preserveJourneyAndProtectPrivateFields() {
        val trip = ActiveTrip(tripId = "example", originLat = 22.5, originLng = 88.4,
            destinationLat = 22.7, destinationLng = 88.5, destinationLabel = "Private Library",
            selectedRouteId = "north", trustedContacts = "private-contact", routeJson = "{}")
        assertEquals(trip, records.decode(trip))
        val row = records.encode(trip)
        assertFalse(row.toString().contains("private-contact"))
        assertEquals("", row.destinationLabel)
        assertEquals(0.0, row.lastLatitude, 0.0)
        assertNotEquals(row.routeJson, records.encode(trip).routeJson)
        assertEquals(trip, records.decode(row))
        assertTrue(runCatching { records.decode(row.copy(state = TripState.COMPLETED)) }.isFailure)
        assertTrue(runCatching { records.decode(row.copy(tripId = "other")) }.isFailure)
    }

    @Test fun rejectSwappedPayloads() {
        val payload = records.seal("incident|a", "private-place")
        assertFalse(payload.contains("private-place"))
        assertEquals("private-place", records.open("incident|a", payload))
        assertTrue(runCatching { records.open("plan|a", payload) }.isFailure)
        assertTrue(runCatching { records.open("incident|a", payload.dropLast(5)) }.isFailure)
    }
}
