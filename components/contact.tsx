"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowIcon } from "./brand-mark";
import { Tile } from "./icons";
import { SignalWave } from "./signal-wave";

const EMAIL = "hello@kepler-industries.com";
// Route publique de Kepler Business : enregistre la demande, prévient le
// studio et envoie un accusé de réception à la personne.
const ENDPOINT = "https://business.kepler-industries.com/api/public/contact";
// Clé publique Cloudflare Turnstile (anti-robot). Vide : pas de widget.
const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";
const TURNSTILE_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

type Turnstile = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id?: string) => void;
  remove: (id?: string) => void;
};
declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

// Charge le script Turnstile une seule fois pour toute la page.
let turnstileScript: Promise<Turnstile> | null = null;
function loadTurnstile(): Promise<Turnstile> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  turnstileScript ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = TURNSTILE_SRC;
    script.async = true;
    script.onload = () =>
      window.turnstile ? resolve(window.turnstile) : reject(new Error("turnstile"));
    script.onerror = () => {
      turnstileScript = null;
      reject(new Error("turnstile"));
    };
    document.head.appendChild(script);
  });
  return turnstileScript;
}

const FIELDS = ["name", "email", "type", "message"] as const;
type FieldName = (typeof FIELDS)[number];
type FieldErrors = Partial<Record<FieldName, string>>;
type Status = "idle" | "sending" | "success" | "invalid" | "rate" | "error";

export function Contact() {
  const t = useTranslations("Contact");
  const f = useTranslations("Contact.fields");
  const locale = useLocale();
  const options = f.raw("typeOptions") as string[];
  const [status, setStatus] = useState<Status>("idle");
  const [errors, setErrors] = useState<FieldErrors>({});
  // Anti-spam : temps écoulé depuis l'affichage du formulaire. Un robot qui
  // poste directement à l'API n'envoie pas cette valeur, ou envoie trop vite.
  const shownAt = useRef<number | null>(null);
  useEffect(() => {
    shownAt.current = Date.now();
  }, []);

  // Cloudflare Turnstile : invisible la plupart du temps, il n'affiche une
  // case à cocher que si Cloudflare a un doute.
  const captchaBox = useRef<HTMLDivElement>(null);
  const captchaId = useRef<string | null>(null);
  const captchaToken = useRef<string>("");
  useEffect(() => {
    if (!TURNSTILE_SITE_KEY || !captchaBox.current) return;
    let cancelled = false;
    loadTurnstile()
      .then((ts) => {
        if (cancelled || !captchaBox.current) return;
        captchaId.current = ts.render(captchaBox.current, {
          sitekey: TURNSTILE_SITE_KEY,
          appearance: "interaction-only",
          theme: "dark",
          language: locale,
          callback: (token: string) => {
            captchaToken.current = token;
          },
          "expired-callback": () => {
            captchaToken.current = "";
          },
          "error-callback": () => {
            captchaToken.current = "";
          },
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (captchaId.current) window.turnstile?.remove(captchaId.current);
      captchaId.current = null;
    };
  }, [locale]);

  // Un jeton ne sert qu'une fois : on en redemande un après chaque envoi.
  const resetCaptcha = () => {
    captchaToken.current = "";
    if (captchaId.current) window.turnstile?.reset(captchaId.current);
  };

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (status === "sending") return;

    const form = e.currentTarget;
    const data = new FormData(form);
    const value = (key: string) => String(data.get(key) ?? "");

    setStatus("sending");
    setErrors({});

    try {
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: value("name").trim(),
          email: value("email").trim(),
          type: value("type"),
          message: value("message").trim(),
          locale,
          source: window.location.href,
          website: value("website"),
          elapsed: shownAt.current ? Date.now() - shownAt.current : null,
          turnstileToken:
            captchaToken.current ||
            String(data.get("cf-turnstile-response") ?? "") ||
            undefined,
        }),
      });
      if (TURNSTILE_SITE_KEY) resetCaptcha();

      if (res.status === 201) {
        form.reset();
        setStatus("success");
        return;
      }

      if (res.status === 400) {
        const body = (await res.json().catch(() => null)) as {
          fields?: Record<string, unknown>;
        } | null;
        const next: FieldErrors = {};
        for (const key of FIELDS) {
          const msg = body?.fields?.[key];
          if (typeof msg === "string") next[key] = msg;
        }
        const first = FIELDS.find((key) => next[key]);
        if (first) {
          setErrors(next);
          setStatus("invalid");
          form.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
          return;
        }
      }

      setStatus(res.status === 429 ? "rate" : "error");
    } catch {
      setStatus("error");
    }
  };

  // Une erreur disparaît dès qu'on corrige le champ concerné.
  const onChange = (e: FormEvent<HTMLFormElement>) => {
    const name = (e.target as HTMLInputElement).name as FieldName;
    if (errors[name]) setErrors((prev) => ({ ...prev, [name]: undefined }));
  };

  const fieldProps = (name: FieldName) =>
    errors[name]
      ? { "aria-invalid": true, "aria-describedby": `f-${name}-error` }
      : {};

  const fieldError = (name: FieldName) =>
    errors[name] ? (
      <p className="field-error" id={`f-${name}-error`}>
        {errors[name]}
      </p>
    ) : null;

  const sending = status === "sending";

  return (
    <section className="section contact" id="contact">
      <div className="bleed" aria-hidden="true">
        <SignalWave />
      </div>

      <header className="contact-head reveal">
        <Tile glyph="mail" accent="#c4b5fd" className="contact-tile" />
        <span className="eyebrow" style={{ marginTop: 28 }}>
          {t("eyebrow")}
        </span>
        <h2 className="contact-title">
          <span className="grad">{t("titleLine1")}</span>
          <span className="hl">{t("titleLine2")}</span>
        </h2>
        <p className="lede">{t("sub")}</p>
      </header>

      {/* method/action : si le visiteur envoie avant le chargement du JS, le
          navigateur poste directement à l'API (qui accepte aussi les
          formulaires classiques) au lieu de mettre ses données dans l'URL. */}
      <form
        className="card form reveal"
        method="post"
        action={ENDPOINT}
        onSubmit={onSubmit}
        onChange={onChange}
        aria-busy={sending}
      >
        <input type="hidden" name="locale" value={locale} />
        {/* Pot de miel : invisible pour un humain, rempli par les robots. */}
        <input
          name="website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          style={{ position: "absolute", left: "-9999px" }}
        />

        <div className="form-row">
          <div className="field">
            <label htmlFor="f-name">{f("name")}</label>
            <input
              id="f-name"
              name="name"
              type="text"
              autoComplete="name"
              placeholder={f("namePlaceholder")}
              required
              {...fieldProps("name")}
            />
            {fieldError("name")}
          </div>
          <div className="field">
            <label htmlFor="f-email">{f("email")}</label>
            <input
              id="f-email"
              name="email"
              type="email"
              autoComplete="email"
              placeholder={f("emailPlaceholder")}
              required
              {...fieldProps("email")}
            />
            {fieldError("email")}
          </div>
        </div>
        <div className="field">
          <label htmlFor="f-type">{f("type")}</label>
          <select
            id="f-type"
            name="type"
            defaultValue={options[0]}
            {...fieldProps("type")}
          >
            {options.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
          {fieldError("type")}
        </div>
        <div className="field">
          <label htmlFor="f-msg">{f("message")}</label>
          <textarea
            id="f-msg"
            name="message"
            placeholder={f("messagePlaceholder")}
            required
            minLength={10}
            {...fieldProps("message")}
          />
          {fieldError("message")}
        </div>
        {TURNSTILE_SITE_KEY ? <div ref={captchaBox} className="form-captcha" /> : null}
        <div className="form-foot">
          <p className="form-direct">
            {t("direct")} <a href={`mailto:${EMAIL}`}>{EMAIL}</a>
          </p>
          <button className="btn btn-primary" type="submit" disabled={sending}>
            {sending ? t("sending") : t("submit")}
            <ArrowIcon />
          </button>
        </div>
        <p
          className={`form-status${
            status === "success"
              ? " is-success"
              : status === "rate" || status === "error"
                ? " is-error"
                : ""
          }`}
          role="status"
          aria-live="polite"
        >
          {status === "success" && t("success")}
          {status === "rate" && t("rateLimited")}
          {status === "error" &&
            t.rich("error", {
              email: EMAIL,
              link: (chunks) => <a href={`mailto:${EMAIL}`}>{chunks}</a>,
            })}
        </p>
      </form>
    </section>
  );
}
