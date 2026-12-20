import type { MachineModel } from '@/models.ts';

export type SamCoupeModel = 'sam-coupe-256' | 'sam-coupe-512';

export function isSamCoupeModel(model: MachineModel): model is SamCoupeModel {
  return model === 'sam-coupe-256' || model === 'sam-coupe-512';
}
