import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";

export default function LogoutButton() {
  const { logout } = useAuth();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(false);

  async function handleLogout() {
    setLoading(true);

    try {
      await logout();
    } finally {
      navigate("/login", { replace: true });
      setLoading(false);
    }
  }

  return (
    <button onClick={handleLogout} aria-disabled={loading}>
      {loading ? "Logging out..." : "Logout"}
    </button>
  );
}