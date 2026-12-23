import { Component, For, Show } from "solid-js";
import { Dialog } from "@kobalte/core/dialog";
import { LoaderCircle, Moon, Power, RotateCcw, X } from "lucide-solid";
import type {
  PowerActionId,
  PowerMenuModalProps,
  PowerMenuOptionId,
} from "@contracts/power.types";
import { KeyBadge } from "@components/common/KeyBadge";

const BUSY_LABELS: Record<PowerActionId, string> = {
  sleep: "Suspendiendo sistema...",
  restart: "Reiniciando sistema...",
  shutdown: "Apagando sistema...",
};

const renderIcon = (id: PowerMenuOptionId) => {
  switch (id) {
    case "sleep":
      return <Moon size={20} aria-hidden="true" />;
    case "restart":
      return <RotateCcw size={20} aria-hidden="true" />;
    case "shutdown":
      return <Power size={20} aria-hidden="true" />;
    case "cancel":
      return <X size={20} aria-hidden="true" />;
  }
};

export const PowerMenuModal: Component<PowerMenuModalProps> = (props) => {
  return (
    <Dialog
      open={props.isOpen}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay class="console-modal-backdrop" />
        <div class="console-modal-center-container">
          <Dialog.Content class="console-game-blade power-menu-blade">
            <header class="power-menu-header">
              <span class="power-menu-header-icon">
                <Power size={22} aria-hidden="true" />
              </span>
              <div>
                <Dialog.Title class="power-menu-title">
                  Energia del sistema
                </Dialog.Title>
                <Dialog.Description class="power-menu-subtitle">
                  Selecciona una accion con el mando, teclado o raton.
                </Dialog.Description>
              </div>
            </header>

            <div class="power-menu-list" role="menu">
              <For each={props.options}>
                {(option, index) => {
                  const isConfirming = () => props.confirmAction === option.id;
                  const isFocused = () => index() === props.selectedIndex;
                  return (
                    <button
                      type="button"
                      role="menuitem"
                      class="power-menu-option"
                      classList={{
                        focused: isFocused(),
                        confirming: isConfirming(),
                        danger: Boolean(option.danger),
                      }}
                      disabled={Boolean(props.busyAction)}
                      onFocus={() => props.onSelectIndex(index())}
                      onClick={() => props.onTrigger(option.id)}
                    >
                      <span class="power-menu-option-icon">
                        {renderIcon(option.id)}
                      </span>
                      <span class="power-menu-option-copy">
                        <strong>
                          {isConfirming()
                            ? `Confirmar: ${option.label}`
                            : option.label}
                        </strong>
                        <small>
                          {isConfirming()
                            ? "Pulsa de nuevo (A) / Enter o haz clic para confirmar."
                            : option.description}
                        </small>
                      </span>
                    </button>
                  );
                }}
              </For>
            </div>

            <Show when={props.busyAction}>
              {(action) => (
                <div class="power-menu-status" role="status">
                  <LoaderCircle size={18} class="spin" aria-hidden="true" />
                  <span>{BUSY_LABELS[action()]}</span>
                </div>
              )}
            </Show>

            <Show when={props.error}>
              <div class="power-menu-error" role="alert">
                {props.error}
              </div>
            </Show>

            <footer class="power-menu-footer">
              <span>
                <KeyBadge gamepad="(A)" kbd="Enter" /> Confirmar
              </span>
              <span>
                <KeyBadge gamepad="(B)" kbd="Esc" /> Cancelar
              </span>
            </footer>
          </Dialog.Content>
        </div>
      </Dialog.Portal>
    </Dialog>
  );
};
