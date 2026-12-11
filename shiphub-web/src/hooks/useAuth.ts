import { useContext } from "react";
import { AuthContext } from "@/features/Auth/context/AuthContext";

export function useAuth() {
    const context = useContext(AuthContext);

    if (!context) {
        throw new Error(
            "useAuth must be used inside AuthProvider"
        );
    }

  return context;
}