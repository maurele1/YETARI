/**
 * Fleet partner core (riders and drivers, §17.0). Riders and drivers are
 * separate partner types with separate pools and rules; this package only
 * shares UI/flows, never their data or dispatch pools.
 */
export type FleetPartnerType = 'RIDER' | 'DRIVER';

export const fleetPartnerTypes: readonly FleetPartnerType[] = ['RIDER', 'DRIVER'];
