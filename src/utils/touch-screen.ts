/** A phone or tablet: a field focused raises its keyboard over what is on screen. */
export const touchScreen = (): boolean => window.matchMedia?.('(pointer: coarse)').matches ?? false;
