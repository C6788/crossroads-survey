// Separate the decorative walkers' stream from vehicle observations.
let state = 1
export function seedPeople(seed: number) {
  state = seed
}
export const unit = () => (state = (state * 16807) % 2147483647) / 2147483647
export const random = (a: number, b: number) => a + unit() * (b - a)
export const integer = (a: number, b: number) => Math.floor(random(a, b + 1))
