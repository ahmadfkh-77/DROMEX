/** DEC-563. Make Receipt: choosing a saved truck fills the driver from that truck's last trip. */
export type DriverFill={driverId:string;autoDriverId:string|null};

/**
 * The change to the driver after a saved truck is chosen, or null to leave it as it is. A driver the
 * Owner chose or typed is never replaced. When the driver was filled from another truck and this one has
 * no eligible last driver, it is cleared so the "filled from last trip" note cannot be wrong. Once a
 * signature is drawn the driver is neither replaced nor cleared, so it never sits under another name.
 */
export function fillDriverForTruck({driverMode,driverId,autoDriverId,lastDriverId,eligibleIds,signed}:{
  driverMode:'saved'|'typed';driverId:string;autoDriverId:string|null;lastDriverId:string|null;eligibleIds:readonly string[];signed:boolean;
}):DriverFill|null{
  if(driverMode!=='saved')return null;
  if(driverId&&driverId!==autoDriverId)return null;
  if(signed)return driverId?{driverId,autoDriverId:null}:null;
  if(lastDriverId&&eligibleIds.includes(lastDriverId))return {driverId:lastDriverId,autoDriverId:lastDriverId};
  return driverId?{driverId:'',autoDriverId:null}:null;
}

export function lastTripDetail(lastTripAt:string,driverName:string|null):string{
  const at=new Date(lastTripAt);
  const time=`${String(at.getHours()).padStart(2,'0')}:${String(at.getMinutes()).padStart(2,'0')}`;
  return [`Last trip ${time}`,driverName].filter(Boolean).join(' · ');
}
