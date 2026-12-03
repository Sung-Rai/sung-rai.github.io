import { createOwnerClient } from "./supabaseClient.js";

// Public sign-in identifier. Supabase Auth verifies the private password.
const OWNER_ACCOUNT = "owner@keamkxn.example";

export function setupOwnerLock(dialog, onChange) {
  const form = dialog.querySelector("form");
  const password = form.elements.password;
  const status = dialog.querySelector("[data-owner-status]");
  const submit = form.querySelector("[type='submit']");
  let client = null;
  let expiresAt = 0;
  let timer;

  const unlocked = () => client !== null && Date.now() < expiresAt;

  async function signOut(previous) {
    try {
      if (previous) await previous.auth.signOut({ scope: "local" });
    } catch {
      // The discarded client cannot be reused. The database still enforces expiry.
    }
  }

  function lock(message = "") {
    const previous = client;
    client = null;
    expiresAt = 0;
    clearTimeout(timer);
    form.reset();
    if (dialog.open) dialog.close();
    onChange(message);
    return signOut(previous);
  }

  function open() {
    if (client) return;
    client = createOwnerClient();
    status.textContent = "";
    submit.disabled = false;
    dialog.showModal();
  }

  dialog.querySelector("[data-owner-cancel]").addEventListener("click", () => lock());
  dialog.addEventListener("cancel", event => {
    event.preventDefault();
    lock();
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled || !client) return;
    const current = client;
    submit.disabled = true;
    status.textContent = "";
    try {
      const login = current.auth.signInWithPassword({ email: OWNER_ACCOUNT, password: password.value });
      password.value = "";
      const { error } = await login;
      if (error) throw error;
      if (current !== client) return;

      const access = await current.rpc("owner_lock_status");
      if (current !== client) return;
      const deadline = Date.parse(access.data?.expires_at ?? "");
      if (access.error || !(deadline > Date.now())) throw new Error("Owner access is unavailable.");

      expiresAt = deadline;
      timer = setTimeout(() => lock("Owner mode expired."), deadline - Date.now());
      dialog.close();
      onChange("Owner mode unlocked.");
    } catch {
      if (current === client) {
        await signOut(current);
        if (current === client) {
          status.textContent = "Could not unlock Owner mode. Check the password and try again.";
          password.focus();
        }
      }
    } finally {
      if (current !== client) await signOut(current);
      else submit.disabled = false;
    }
  });

  async function write(rpc, args) {
    if (!unlocked()) {
      lock("Owner mode expired. Unlock it to make changes.");
      throw new Error("Owner mode expired.");
    }
    const current = client;
    const { data, error } = await current.rpc(rpc, args);
    if (error?.code === "42501" && client === current) lock("Owner mode is no longer authorized.");
    if (error) throw error;
    return data;
  }

  return {
    open, lock, unlocked,
    save(playerId, nickname) {
      return write("save_player_nickname", { target_player: playerId, new_nickname: nickname });
    },
    createPlayer(username, nickname, rating) {
      return write("create_registered_player", { username, nickname, rating });
    },
    setPlayerActivity(playerId, revision, active) {
      return write("set_player_activity", { target_player: playerId, expected_revision: revision, active });
    },
    saveRoleRatingSettings(revision, model) {
      return write("save_role_rating_settings", {
        expected_revision: revision, new_fraction: model.fraction, new_penalties: model.penalties,
        new_weights: model.weights, new_overrides: model.overrides
      });
    }
  };
}
