import { useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";

import { useAuth } from "@/hooks/useAuth";
import { TextField } from "@/components/ui/Field/TextField";
import { Button } from "@/components/ui/Button/Button";

import styles from "./LoginForm.module.css";

type AccountType = "ADMIN" | "SELLER";

const ACCOUNT_TYPES: { value: AccountType; label: string; subtitle: string }[] = [
    { value: "SELLER", label: "Seller", subtitle: "Sign in to manage your shipments and products." },
    { value: "ADMIN", label: "Admin", subtitle: "Sign in to track and manage your orders." },
];

// where each account type lands after login
const HOME: Record<AccountType, string> = {
    ADMIN: "/orders",
    SELLER: "/my-orders",
};

function GoogleIcon() {
    return (
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1z" />
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z" />
            <path fill="#FBBC05" d="M5.84 14.1a6.6 6.6 0 0 1 0-4.2V7.06H2.18a11 11 0 0 0 0 9.88l3.66-2.84z" />
            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z" />
        </svg>
    );
}

export default function LoginForm() {
    const { user, login, isAuthenticated, loading } = useAuth();

    const navigate = useNavigate();
    const location = useLocation();
    const from: string | undefined = location.state?.from?.pathname;

    // if they were sent here from a SELLER page, start on the Seller tab
    const [accountType, setAccountType] = useState<AccountType>('SELLER')
    //     from?.startsWith("/SELLER") ? "SELLER" : "ADMIN"
    // );
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [error, setError] = useState("");
    const [submitting, setSubmitting] = useState(false);

    if (loading) {
        return <p className={styles.loading}>Checking your session...</p>;
    }

    if (isAuthenticated && user) {
        return <Navigate to={HOME[user.role as AccountType]} replace />;
    }

    const current = ACCOUNT_TYPES.find(t => t.value === accountType)!;

    function handleTypeChange(type: AccountType) {
        if (submitting || type === accountType) return;
        setAccountType(type);
        setError("");
    }

    async function handleSubmit(e: FormEvent<HTMLFormElement>) {
        e.preventDefault();
        if (submitting) return;

        setError("");
        setSubmitting(true);

        try {
            const loggedInUser = await login(email.trim(), password);
            navigate(from ?? HOME[loggedInUser.role as AccountType], { replace: true });
        } catch (err) {
            setError(err instanceof Error ? err.message : "Unable to sign in. Please try again.");
        } finally {
            setSubmitting(false);
        }
    }

    return (
        <section className={styles.card}>
            <header className={styles.header}>
                <div className={styles.brand}>
                    <span className={styles.brandMark}>S</span>
                    <span>ShipHub</span>
                </div>

                <h1 className={styles.title}>Welcome back</h1>
                <p className={styles.subtitle}>{current.subtitle}</p>
            </header>

            <div className={styles.switch} role="radiogroup" aria-label="Account type">
                {ACCOUNT_TYPES.map(type => (
                    <button
                        key={type.value}
                        type="button"
                        role="radio"
                        aria-checked={accountType === type.value}
                        className={`${styles.switchOption} ${
                            accountType === type.value ? styles.switchActive : ""
                        }`}
                        onClick={() => handleTypeChange(type.value)}
                        aria-disabled={submitting}
                    >
                        {type.label}
                    </button>
                ))}
            </div>

            <button type="button" className={styles.googleButton} aria-disabled={submitting}>
                <GoogleIcon />
                <span>Continue with Google</span>
            </button>

            <div className={styles.divider}>
                <span>or</span>
            </div>

            <form className={styles.form} onSubmit={handleSubmit}>
                <TextField
                    id="email"
                    label="Email address"
                    type="email"
                    placeholder="you@example.com"
                    value={email}
                    onChange={setEmail}
                    autoComplete="username"
                    required
                    disabled={submitting}
                />

                <TextField
                    id="password"
                    label="Password"
                    type="password"
                    placeholder="Enter your password"
                    value={password}
                    onChange={setPassword}
                    autoComplete="current-password"
                    required
                    disabled={submitting}
                />

                <a className={styles.forgot} href="/forgot-password">
                    Forgot password?
                </a>

                {error && (
                    <div className={styles.error} role="alert">
                        {error}
                    </div>
                )}

                <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    loading={submitting}
                    loadingText="Signing in..."
                    disabled={!email.trim() || !password}
                    className={styles.submitButton}
                >
                    Sign in
                </Button>
            </form>
        </section>
    );
}