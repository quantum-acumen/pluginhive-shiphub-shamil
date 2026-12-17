import { createBrowserRouter, Navigate } from "react-router-dom";
import { HomePage } from "@/pages/Home";
import { OrdersPage } from "@/pages/Orders";
import { OrderDetailsPage } from "@/pages/OrderDetails";
import { MainLayout } from '@/components/layout/MainLayout'
import LoginPage from "@/pages/LoginPage";
import RequireAuth from "@/features/Auth/guards/RequireAuth";
import { SellerOrdersPage } from "@/pages/SellerOrderPage";
import { SellerShipmentsPage } from "@/pages/SellerShipmentsPage";
import { SellerDashboard } from "@/features/SellerDashboard/components/SellerDashboard";

export const router = createBrowserRouter([
  {
    element: <MainLayout />,
    children: [
        {
        path: "/",
        element: <HomePage />,
        },
        {
        path: "/login",
        element: <LoginPage />,
        },
        {
        path: "/forbidden",
        element: <h2>403 - Access denied</h2>,
        },
        {
            element: <RequireAuth roles={["ADMIN"]} />,
            children: [
                {
                    path: "/orders",
                    element: <OrdersPage />,
                },
                {
                    path: "/orders/:id",
                    element: <OrderDetailsPage />,
                },
            ],
        },
        {
            element: <RequireAuth roles={["SELLER"]} />,
            children: [
                { path: "/", element: <Navigate to="/dashboard" replace /> },
                { path: "/dashboard", element: <SellerDashboard /> },
                { path: "/my-orders", element: <SellerOrdersPage /> },
                { path: "/shipments", element: <SellerShipmentsPage /> },
            ],
        },
    ],
  },
]);