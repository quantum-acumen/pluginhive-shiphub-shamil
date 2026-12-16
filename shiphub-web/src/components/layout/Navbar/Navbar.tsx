import { useEffect, useMemo, useRef, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import styles from "./Navbar.module.css";
import { useAuth } from "@/hooks/useAuth";
import { ManagePage } from "@/types/manage.types";
import { getVisibleItems } from "@/libs/getVisibleItems";
import { MANAGE_ITEMS, PAGE_ROUTES } from "@/config/manage-items";

export default function Navbar() {
    const [isOpen, setIsOpen] = useState(false);
    const navRef = useRef<HTMLElement>(null);
    
    const { isAuthenticated, user, loading, logout } = useAuth();
    const { pathname } = useLocation();
    const navigate = useNavigate()

    function getCurrentPage(pathname: string): ManagePage | null {
    const match = PAGE_ROUTES.find(
        ({ path }) => pathname === path || pathname.startsWith(path + "/")
    );
    return match?.page ?? null;   // null = "none of these pages"
    }

    const currentPage = getCurrentPage(pathname);

    const items = useMemo(() => {
            return getVisibleItems(
            MANAGE_ITEMS,
            user?.role,
            currentPage ?? "",
        );
    }, [user?.role, currentPage]);

    const handleAction = async (id: string) => {
        if (id === "logout") {
            setIsOpen(false);
            await logout();
            navigate("/login", { replace: true });
        }
    };

  // Close the panel on outside click or Escape
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
		if (navRef.current && !navRef.current.contains(e.target as Node)) {
			setIsOpen(false);
		}
    };
    const handleEscape = (e: KeyboardEvent) => {
      	if (e.key === "Escape") setIsOpen(false);
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
		document.removeEventListener("mousedown", handleClickOutside);
		document.removeEventListener("keydown", handleEscape);
    };
  }, []);

  return (
    <header ref={navRef} className={styles.navbarHeader}>
        <nav className={styles.navbar}>
            <NavLink to="/" className={styles.logo}>
                <img src="/shiphub.svg" alt="" className={styles.logoIcon} />
                Shiphub
            </NavLink>

        {!loading && (
            <div className={styles.actions}>
                {isAuthenticated ? (
                <>
                    <button
                    type="button"
                    aria-label="Manage"
                    aria-expanded={isOpen}
                    onClick={() => setIsOpen((prev) => !prev)}
                    className={`${styles.manageBtn} ${isOpen ? styles.open : ""}`}
                    >
                        {/* <img src={manageIcon} alt="" width="20" height="20" /> */}
                    <svg
                    xmlns="http://w3.org"
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    >
                    <circle cx="12" cy="12" r="3" />
                    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
                    </svg>
                    </button>
                {/* <LogoutButton /> */}
                </>
                ) : pathname.startsWith("/login") ? null : (
                    <NavLink to="/login" className={styles.loginBtn}>
                        Login
                    </NavLink>
                )}
            </div>
            )}
        </nav>

      <div className={`${styles.extension} ${isOpen ? styles.open : ""}`}>
        <div className={styles.extensionInner}>
          <div className={styles.extensionContent}>
           <div className={styles.grid}>
                {items.map((item) => {
                    const cardClass = `
                    ${styles.card}
                    ${item.variant ? styles[item.variant] : ""}
                    ${item.href && pathname.startsWith(item.href) ? styles.active : ""}
                    `;

                    if (item.type === "navlink") {
                        return (
                            <NavLink
                            key={item.id}
                            to={item.href!}
                            onClick={() => setIsOpen(false)}
                            className={cardClass}
                            >
                            <h4 className={styles.cardTitle}>{item.title}</h4>
                            <p className={styles.cardText}>{item.description}</p>
                                </NavLink>
                        );
                    }

                    return (
                        <button
                            key={item.id}
                            type="button"
                            onClick={() => handleAction(item.id)}
                            className={cardClass}
                        >
                        <h4 className={styles.cardTitle}>{item.title}</h4>
                        <p className={styles.cardText}>{item.description}</p>
                    </button>
                    );
                })}
                </div>
          </div>
        </div>
      </div>

        {isAuthenticated && (
            <div className={`${styles.extension} ${isOpen ? styles.open : ""}`}>
                {/* ...your existing extensionInner / grid, unchanged */}
            </div>
        )}
    </header>
  );
}