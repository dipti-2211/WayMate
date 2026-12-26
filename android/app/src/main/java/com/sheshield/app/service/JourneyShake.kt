package com.sheshield.app.service

import android.content.Context
import android.hardware.*
import com.sheshield.app.util.ShakeDetector

/** Owned by the existing journey foreground service. No idle sensor collection. */
class JourneyShake(context:Context,private val onShake:(String)->Unit): SensorEventListener {
    private val manager=context.getSystemService(SensorManager::class.java)
    private var journey:String?=null
    private var detector=ShakeDetector()
    fun monitor(id:String?):Boolean {
        if(id==journey)return true
        manager.unregisterListener(this)
        journey=null
        if(id==null)return true
        val sensor=manager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)?:return false
        if(!manager.registerListener(this,sensor,SensorManager.SENSOR_DELAY_GAME))return false
        detector=ShakeDetector()
        journey=id
        return true
    }
    override fun onSensorChanged(event:SensorEvent){
        val id=journey?:return
        val v=event.values
        if(detector.sample(event.timestamp/1_000_000,v[0],v[1],v[2]))onShake(id)
    }
    override fun onAccuracyChanged(sensor:Sensor?,accuracy:Int){}
}
