import assert from "node:assert/strict";
import test from "node:test";
import { createRoot } from "solid-js";
import { usePowerMenu } from "@hooks/usePowerMenu";
import { SoundFxService } from "@services/audio/sound-fx.service";
import type { PowerActionId } from "@contracts/power.types";

test("PowerMenu: navigation wraps, requires 2-step confirmation and handles cancel/errors", async () => {
  const executed: PowerActionId[] = [];
  let shouldFail = false;

  await createRoot(async (dispose) => {
    const soundFx = new SoundFxService();
    soundFx.setEnabled(false);
    const menu = usePowerMenu({
      soundFx,
      onExecute: async (action) => {
        if (shouldFail) throw new Error("Polkit denegado");
        executed.push(action);
      },
    });

    menu.open();
    assert.equal(menu.isOpen(), true);
    assert.equal(menu.selectedIndex(), 0);
    assert.equal(menu.confirmAction(), null);

    // Wrap upward from 0 -> 3 (cancel)
    menu.handleAction("NAV_UP");
    assert.equal(menu.selectedIndex(), 3);
    menu.handleAction("BUTTON_A");
    assert.equal(menu.isOpen(), false);
    assert.deepEqual(executed, []);

    // Reopen, select sleep (0), 2-step confirm closes after success
    menu.open();
    menu.handleAction("BUTTON_A");
    assert.equal(menu.confirmAction(), "sleep");
    assert.deepEqual(executed, []);

    // Back clears confirmation before closing
    menu.handleAction("BUTTON_B");
    assert.equal(menu.confirmAction(), null);
    assert.equal(menu.isOpen(), true);

    menu.handleAction("BUTTON_A");
    assert.equal(menu.confirmAction(), "sleep");
    menu.handleAction("BUTTON_A");
    await Promise.resolve();
    assert.deepEqual(executed, ["sleep"]);
    assert.equal(menu.isOpen(), false);

    // Error keeps modal open and surfaces message
    shouldFail = true;
    menu.open();
    menu.handleAction("NAV_DOWN");
    menu.handleAction("NAV_DOWN"); // shutdown
    assert.equal(menu.selectedIndex(), 2);
    await menu.trigger("shutdown");
    await menu.trigger("shutdown");
    assert.equal(menu.error(), "Polkit denegado");
    assert.equal(menu.confirmAction(), null);
    assert.equal(menu.busyAction(), null);
    assert.equal(menu.isOpen(), true);

    dispose();
  });
});
