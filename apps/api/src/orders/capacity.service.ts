import { Injectable } from '@nestjs/common';
import type { OrderType, SizeClass } from '../generated/prisma/enums';
import { VEHICLE_TYPES, type VehicleType } from '../rules/registry';
import { RulesService } from '../rules/rules.service';
import type { ScopeContext } from '../rules/scope.service';

const SIZE_ORDER: readonly SizeClass[] = ['SMALL', 'MEDIUM', 'LARGE', 'BULKY'];

export interface Load {
  sizeClass: SizeClass | null;
  weightGrams: number | null;
  equipment: readonly string[];
}

/** What an order needs from the vehicle, as frozen on the order. */
export const loadOf = (o: { sizeClass: SizeClass | null; weightGrams: number | null; equipment: readonly string[] }): Load => ({ sizeClass: o.sizeClass, weightGrams: o.weightGrams, equipment: o.equipment });

type Scope = ScopeContext;

export const sizeRank = (s: SizeClass | string | null) => (s ? SIZE_ORDER.indexOf(s as SizeClass) : 0);
export const isVehicleType = (v: string): v is VehicleType => (VEHICLE_TYPES as readonly string[]).includes(v);

/**
 * Vehicle capacity (§16.28): which vehicle types may carry a job, from the
 * Rules center (types in service, largest size and heaviest load per type,
 * hot bag for meals). Quotes refuse what no vehicle in service can carry;
 * dispatch only offers a job to riders whose vehicle and equipment fit.
 */
@Injectable()
export class CapacityService {
  constructor(private readonly rules: RulesService) {}

  /** Equipment the job needs: a hot bag for meals when the city asks for it. */
  async equipmentFor(service: OrderType, scope: Scope, at?: Date): Promise<string[]> {
    if (service !== 'FOOD') return [];
    return (await this.rules.get('capacity.hotBagForFood', scope, at)).value === true ? ['HOT_BAG'] : [];
  }

  /** Can this vehicle type carry this load here? Unknown weights count as zero. */
  async fits(vehicleType: string, load: Load, scope: Scope, at?: Date): Promise<boolean> {
    if (!isVehicleType(vehicleType)) return false;
    const [size, grams] = await Promise.all([this.rules.get(`capacity.maxSize.${vehicleType}`, scope, at), this.rules.get(`capacity.maxWeightGrams.${vehicleType}`, scope, at)]);
    if (sizeRank(load.sizeClass) > sizeRank(size.value as string)) return false;
    return load.weightGrams === null || load.weightGrams <= (grams.value as number);
  }

  /** Vehicle types in service here that can carry the load (may be empty). */
  async vehiclesFor(load: Load, scope: Scope, at?: Date): Promise<VehicleType[]> {
    const inService = ((await this.rules.get('capacity.vehicleTypes', scope, at)).value as string[]).filter(isVehicleType);
    const ok = await Promise.all(inService.map((v) => this.fits(v, load, scope, at)));
    return inService.filter((_, i) => ok[i]);
  }

  /** Can this rider (vehicle + equipment) take this job? */
  async riderCanCarry(rider: { vehicleType: string; equipment: readonly string[] }, load: Load, scope: Scope, at?: Date): Promise<boolean> {
    if (!load.equipment.every((e) => rider.equipment.includes(e))) return false;
    const inService = (await this.rules.get('capacity.vehicleTypes', scope, at)).value as string[];
    return inService.includes(rider.vehicleType) && this.fits(rider.vehicleType, load, scope, at);
  }
}
