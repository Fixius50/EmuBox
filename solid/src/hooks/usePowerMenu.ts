import { createSignal } from "solid-js";
import type { InputAction } from "@contracts/input.types";
import type {
  PowerActionId,
  PowerMenuOption,
  PowerMenuOptionId,
  UsePowerMenuOptions,
} from "@contracts/power.types";

export const POWER_MENU_OPTIONS: readonly PowerMenuOption[] = [
  {
    id: "sleep",
    label: "Suspender",
    description: "Pone la consola en bajo consumo conservando la sesion.",
  },
  {
    id: "restart",
    label: "Reiniciar",
    description:
      "Reinicia el sistema completo y aplica actualizaciones al arrancar.",
  },
  {
    id: "shutdown",
    label: "Apagar",
    description: "Cierra EmuBox y apaga el equipo de forma segura.",
    danger: true,
  },
  {
    id: "cancel",
    label: "Cancelar",
    description: "Vuelve a la biblioteca sin realizar cambios.",
  },
] as const;

export function usePowerMenu(options: UsePowerMenuOptions) {
  const [isOpen, setIsOpen] = createSignal(false);
  const [selectedIndex, setSelectedIndex] = createSignal(0);
  const [confirmAction, setConfirmAction] = createSignal<PowerActionId | null>(
    null,
  );
  const [busyAction, setBusyAction] = createSignal<PowerActionId | null>(null);
  const [error, setError] = createSignal("");

  const open = () => {
    setSelectedIndex(0);
    setConfirmAction(null);
    setError("");
    setIsOpen(true);
    options.soundFx.playSelect();
  };

  const close = () => {
    if (busyAction()) return;
    setIsOpen(false);
    setConfirmAction(null);
    setError("");
    options.soundFx.playBack();
  };

  const trigger = async (id: PowerMenuOptionId) => {
    if (busyAction()) return;
    if (id === "cancel") {
      close();
      return;
    }
    const index = POWER_MENU_OPTIONS.findIndex((option) => option.id === id);
    if (index >= 0) setSelectedIndex(index);

    if (confirmAction() !== id) {
      setConfirmAction(id);
      setError("");
      options.soundFx.playSelect();
      return;
    }

    setBusyAction(id);
    setError("");
    options.soundFx.playSelect();
    try {
      await options.onExecute(id);
      setBusyAction(null);
      if (id === "sleep") {
        setConfirmAction(null);
        setIsOpen(false);
      }
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : typeof err === "string"
            ? err
            : err &&
                typeof err === "object" &&
                "message" in err &&
                typeof err.message === "string"
              ? err.message
              : "No se pudo ejecutar la accion de energia.";
      setError(message);
      setConfirmAction(null);
      setBusyAction(null);
    }
  };

  const handleAction = (action: InputAction) => {
    const count = POWER_MENU_OPTIONS.length;
    switch (action) {
      case "NAV_UP":
      case "NAV_LEFT":
        setSelectedIndex((current) => (current - 1 + count) % count);
        setConfirmAction(null);
        options.soundFx.playMove();
        break;
      case "NAV_DOWN":
      case "NAV_RIGHT":
        setSelectedIndex((current) => (current + 1) % count);
        setConfirmAction(null);
        options.soundFx.playMove();
        break;
      case "BUTTON_A": {
        const current = POWER_MENU_OPTIONS[selectedIndex()];
        if (current) void trigger(current.id);
        break;
      }
      case "BUTTON_B":
      case "BUTTON_START":
      case "HOME":
        if (confirmAction()) {
          setConfirmAction(null);
          options.soundFx.playBack();
        } else {
          close();
        }
        break;
      default:
        break;
    }
  };

  return {
    options: POWER_MENU_OPTIONS,
    isOpen,
    selectedIndex,
    setSelectedIndex,
    confirmAction,
    busyAction,
    error,
    open,
    close,
    trigger,
    handleAction,
  };
}
