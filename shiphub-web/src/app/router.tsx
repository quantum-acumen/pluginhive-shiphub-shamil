import { createBrowserRouter } from "react-router-dom";
import { HomePage } from "@/pages/Home";
import { OrdersPage } from "@/pages/Orders";
import { OrderDetailsPage } from "@/pages/OrderDetails";
import { MainLayout } from '@/components/layout/MainLayout'

export const router = createBrowserRouter([
  {
    element: <MainLayout />,
    errorElement: <h2>Something went wrong!</h2>,
    children: [
      {
        path: "/",
        element: <HomePage />,
      },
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
]);