// Shared expiry and deletion rules for legacy SQLite and PostgreSQL.
export class RetentionStore {
  async purgeRegistrations(now,includeRecovery=false){
    for(const kind of includeRecovery?['registration','recovery','replacement']:['registration']){
      for(const row of await this.list(kind))if(row.expires_at_ms<=now)await this.remove(kind,row.id);
    }
  }
  // Only new records explicitly stamped under the configured policy can expire.
  async sweep(now){
    if(!this.retention)return;
    for(const t of await this.list('trip')){
      if(['COMPLETED','CANCELLED'].includes(t.state)&&t.ended_at_ms>0&&t.retention_days>0&&
         now>=t.ended_at_ms+t.retention_days*86400000)await this.deleteJourney(t);
    }
    const finished=new Set(['ACKNOWLEDGED','EXHAUSTED','UNAVAILABLE','NO_CONTACTS','CANCELLED','DEVICE_ONLY','SMS_DELIVERED','SMS_PARTIAL','SMS_UNCONFIRMED']);
    for(const incident of await this.list('sos')){
      if(incident.trip_id||!finished.has(incident.status)||!(incident.retention_days>0)||
        !(incident.updated_at_ms>0)||now<incident.updated_at_ms+incident.retention_days*86400000)continue;
      await this.atomic(async()=>{
        const ids=new Set([incident.id]);
        await this.removeIncident(incident);
        for(const row of await this.list('sms_attempt',incident.owner)){
          if(row.incident_id!==incident.id)continue;
          ids.add(row.id);
          await this.remove('sms_attempt',row.id);
        }
        await this.removeReplies(incident.owner,ids);
      });
    }
    for(const kind of ['share','guardian','plan','reroute','refresh','session']){
      for(const r of await this.list(kind)){
        if(r.retention_from_ms>0&&r.expires_at_ms<=now&&(!r.refresh_id||!await this.get('refresh',r.refresh_id)))await this.remove(kind,r.id);
      }
    }
  }
  async removeIncident(incident){
    for(const key of incident.attempt_ids){
      await this.remove('attempt',key);
      await this.remove('plivo_receipt',key);
    }
    await this.remove('sos',incident.id);
  }
  async deleteJourney(trip){
    await this.atomic(async()=>{
      const owner=trip.owner,ids=new Set([trip.id]);
      for(const incident of await this.list('sos',owner))if(incident.trip_id===trip.id){
        ids.add(incident.id);
        await this.removeIncident(incident);
      }
      for(const kind of ['share','guardian','sms_attempt'])for(const row of await this.list(kind,owner)){
        if(row.trip_id===trip.id||ids.has(row.incident_id)){
          ids.add(row.id);await this.remove(kind,row.id);
        }
      }
      await this.remove('trip',trip.id);await this.remove('reroute',trip.id);
      if(trip.plan_id&&!(await this.list('trip',owner)).some(t=>t.plan_id===trip.plan_id))await this.remove('plan',trip.plan_id);
      // Include old command snapshots, even those created before plan_id was stored.
      await this.removeReplies(owner,ids,trip.id);
    });
  }
}
