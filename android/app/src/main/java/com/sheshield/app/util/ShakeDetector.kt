package com.sheshield.app.util

/** Three distinct high acceleration peaks with a return toward gravity between peaks. */
class ShakeDetector {
    private var armed=true
    private var count=0
    private var first=0L
    private var last=-1L
    private var cooldownUntil=0L

    fun sample(ms:Long,x:Float,y:Float,z:Float):Boolean {
        val squared=x*x+y*y+z*z
        if(!squared.isFinite() || ms<cooldownUntil || ms<=last)return false
        if(squared<15f*15f)armed=true
        if(!armed || squared<26f*26f)return false
        armed=false
        if(count>0 && ms-last<170)return false
        if(count==0 || ms-first>1500 || ms-last>750){
            first=ms
            count=0
        }
        last=ms
        if(++count<3)return false
        count=0
        cooldownUntil=ms+30000
        return true
    }
}
