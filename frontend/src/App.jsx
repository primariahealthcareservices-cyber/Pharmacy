import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import { useAuth } from "./context/AuthContext";
import Layout, { PHARMACIST_ROLE, PHARMACIST_PATHS } from "./components/Layout";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import Medicines from "./pages/Medicines";
import ReferenceMedicines from "./pages/ReferenceMedicines";
import Manufacturers from "./pages/Manufacturers";
import Vendors from "./pages/Vendors";
import Customers from "./pages/Customers";
// import Purchases from "./pages/Purchases";   // HIDDEN: Purchases page (uncomment to restore)
import NewPurchase from "./pages/NewPurchase";
import Inventory from "./pages/Inventory";
import POS from "./pages/POS";
import Sales from "./pages/Sales";
import Expenses from "./pages/Expenses";
import Payments from "./pages/Payments";
import Reports from "./pages/Reports";
import Users from "./pages/Users";

function Protected({ children }) {
  const { user } = useAuth();
  const location = useLocation();

  if (!user) return <Navigate to="/login" replace />;

  // Pharmacist can open only the allowed pages
  if (
    user.role === PHARMACIST_ROLE &&
    !PHARMACIST_PATHS.includes(location.pathname)
  ) {
    return <Navigate to="/" replace />;
  }
  return children;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<Protected><Layout /></Protected>}>
        <Route path="/" element={<Dashboard />} />
        <Route path="/medicines" element={<Medicines />} />
        <Route path="/reference-medicines" element={<ReferenceMedicines />} />
        <Route path="/manufacturers" element={<Manufacturers />} />
        <Route path="/vendors" element={<Vendors />} />
        <Route path="/customers" element={<Customers />} />
        {/* HIDDEN: Purchases page (uncomment this route and the import above to restore)
        <Route path="/purchases" element={<Purchases />} />
        */}
        <Route path="/purchases/new" element={<NewPurchase />} />
        <Route path="/inventory" element={<Inventory />} />
        <Route path="/pos" element={<POS />} />
        <Route path="/sales" element={<Sales />} />
        <Route path="/expenses" element={<Expenses />} />
        <Route path="/payments" element={<Payments />} />
        <Route path="/reports" element={<Reports />} />
        <Route path="/users" element={<Users />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}