// import type { ReactNode } from 'react';
// import { Navigate, useLocation } from 'react-router-dom';
// import { useAuth } from '../hooks/useAuth';
// import type { Role } from '../types';

// type Props = {
//   roles?: Role[];   // omit to require login only
//   children: ReactNode;
// };

// export default function RequireRole({ roles, children }: Props) {
//   const { user, loading } = useAuth();
//   const location = useLocation();

//   if (loading) return null; // or a spinner

//   if (!user) {
//     // remember where they were going, so login can send them back
//     return <Navigate to="/login" replace state={{ from: location.pathname }} />;
//   }

//   if (roles && !roles.includes(user.role)) {
//     return <Navigate to="/forbidden" replace />;
//   }

//   return <>{children}</>;
// }