import type { Solver } from "./types";
import { imageToTextSolver } from "./image-to-text";
import { gridSelectSolver } from "./grid-select";
import { audioSolver } from "./audio";
import { sliderSolver } from "./slider";
import { antiCloudflareSolver, recaptchaV2Solver, turnstileSolver } from "./browser";

export const SOLVERS: Solver<any>[] = [
  imageToTextSolver,
  gridSelectSolver,
  audioSolver,
  sliderSolver,
  turnstileSolver,
  antiCloudflareSolver,
  recaptchaV2Solver,
];

export function getSolver(type: string): Solver<any> | undefined {
  return SOLVERS.find((s) => s.type === type);
}

export const SOLVER_META = SOLVERS.map(({ type, title, description, needs }) => ({ type, title, description, needs }));

export type { Solver, SolveContext } from "./types";
