import { google } from "googleapis";
import { supabaseAdmin } from "@/lib/supabase-admin";

interface FirebaseServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

export type PushResult =
  | { ok: true; sent: number; skipped?: "no_config" | "no_tokens" }
  | { ok: false; error: string };

let cachedServiceAccount: FirebaseServiceAccount | null | undefined = undefined;
let cachedRawEnv: string | undefined = undefined;

function getServiceAccount(): FirebaseServiceAccount | null {
  const raw = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || "").trim();
  if (cachedServiceAccount !== undefined && cachedRawEnv === raw) {
    return cachedServiceAccount;
  }

  cachedRawEnv = raw;

  if (!raw) {
    cachedServiceAccount = null;
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<FirebaseServiceAccount>;
    const project_id = typeof parsed.project_id === "string" ? parsed.project_id.trim() : "";
    const client_email = typeof parsed.client_email === "string" ? parsed.client_email.trim() : "";
    const private_key =
      typeof parsed.private_key === "string"
        ? parsed.private_key.replace(/\\n/g, "\n").trim()
        : "";

    if (!project_id || !client_email || !private_key) {
      cachedServiceAccount = null;
      return null;
    }

    cachedServiceAccount = { project_id, client_email, private_key };
    return cachedServiceAccount;
  } catch {
    cachedServiceAccount = null;
    return null;
  }
}

export async function sendPushToUser(
  userId: string,
  title: string,
  body: string,
  data: Record<string, string> = {}
): Promise<PushResult> {
  const serviceAccount = getServiceAccount();
  if (!serviceAccount) {
    return { ok: true, sent: 0, skipped: "no_config" };
  }

  try {
    const { data: tokenRows, error: fetchError } = await supabaseAdmin
      .from("push_tokens")
      .select("token")
      .eq("user_id", userId);

    if (fetchError) {
      console.error("[push-sender] Gagal mengambil token:", fetchError);
      return { ok: false, error: fetchError.message };
    }

    const tokens = (tokenRows || [])
      .map((row) => (typeof row.token === "string" ? row.token.trim() : ""))
      .filter(Boolean);

    if (tokens.length === 0) {
      return { ok: true, sent: 0, skipped: "no_tokens" };
    }

    const jwtClient = new google.auth.JWT({
      email: serviceAccount.client_email,
      key: serviceAccount.private_key,
      scopes: ["https://www.googleapis.com/auth/firebase.messaging"],
    });

    const authResult = await jwtClient.authorize();
    const accessToken = authResult?.access_token;

    if (!accessToken) {
      return { ok: false, error: "Gagal mendapatkan access token FCM" };
    }

    const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(
      serviceAccount.project_id
    )}/messages:send`;

    const invalidTokens: string[] = [];
    let sent = 0;

    await Promise.all(
      tokens.map(async (token) => {
        try {
          const res = await fetch(endpoint, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              message: {
                token,
                notification: { title, body },
                data,
                android: {
                  priority: "HIGH",
                  notification: {
                    channel_id: "default",
                    sound: "default",
                  },
                },
              },
            }),
          });

          if (res.ok) {
            sent += 1;
            return;
          }

          const errText = await res.text().catch(() => "");
          if (res.status === 404 || errText.includes("UNREGISTERED")) {
            invalidTokens.push(token);
            return;
          }

          console.error(
            "[push-sender] Gagal mengirim ke FCM:",
            res.status,
            errText.slice(0, 200)
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.error("[push-sender] Error jaringan FCM:", msg.slice(0, 200));
        }
      })
    );

    if (invalidTokens.length > 0) {
      const { error: deleteError } = await supabaseAdmin
        .from("push_tokens")
        .delete()
        .in("token", invalidTokens);

      if (deleteError) {
        console.error("[push-sender] Gagal menghapus token kadaluarsa:", deleteError);
      }
    }

    return { ok: true, sent };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[push-sender] Error:", message.slice(0, 200));
    return { ok: false, error: message.slice(0, 200) };
  }
}
