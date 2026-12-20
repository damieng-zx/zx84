export type SamCoupeModel = 'sam-coupe-256' | 'sam-coupe-512';

export function isSamCoupeModel(model: string): model is SamCoupeModel {
  return model === 'sam-coupe-256' || model === 'sam-coupe-512';
}
