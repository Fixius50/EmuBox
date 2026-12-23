import type { SoundFxService } from "@services/audio/sound-fx.service";

export type PowerActionId = "sleep" | "restart" | "shutdown";
export type PowerMenuOptionId = PowerActionId | "cancel";

export interface PowerMenuOption {
  id: PowerMenuOptionId;
  label: string;
  description: string;
  danger?: boolean;
}

export interface UsePowerMenuOptions {
  soundFx: SoundFxService;
  onExecute: (action: PowerActionId) => Promise<void>;
}

export interface PowerMenuModalProps {
  isOpen: boolean;
  options: readonly PowerMenuOption[];
  selectedIndex: number;
  confirmAction: PowerActionId | null;
  busyAction: PowerActionId | null;
  error: string;
  onSelectIndex: (index: number) => void;
  onTrigger: (id: PowerMenuOptionId) => void;
  onClose: () => void;
}
