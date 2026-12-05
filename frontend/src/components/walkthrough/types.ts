import type { AppPage } from "../../types/navigation";

export type WalkthroughCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";

export interface WalkthroughStep {
  id: string;
  title: string;
  description: string;
  page: AppPage;
  target?: string;
  preferredCorner?: WalkthroughCorner;
}