/** What the platform needs from any charging network. One implementation per protocol. */
export interface ChargerAdapter {
  /** Asks the charger to start. true: it accepted; the session begins only when the charger reports it. */
  remoteStart(chargePointId: string, connector: number, idTag: string): Promise<boolean>;
  remoteStop(chargePointId: string, transactionId: number): Promise<boolean>;
}
/** What a charger reports back. Implemented by the session service. */
export interface ChargerEvents {
  started(chargePointId: string, connector: number, idTag: string, meterWh: number, at: string): Promise<{ accepted: boolean; transactionId: number }>;
  metered(chargePointId: string, transactionId: number, sample: { energyWh?: number; powerW?: number; socPercent?: number }): Promise<void>;
  stopped(chargePointId: string, transactionId: number, meterWh: number, reason: string, at: string): Promise<void>;
  authorize(idTag: string): Promise<boolean>;
}
export class ChargerUnavailable extends Error {}
