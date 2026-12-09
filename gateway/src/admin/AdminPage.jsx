import { NavLink, Navigate, Route, Routes, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import Encabezado, { AccionEncabezado } from '../Encabezado.jsx';
import PersonasTab from './PersonasTab.jsx';
import EquiposTab from './EquiposTab.jsx';
import AplicacionesTab from './AplicacionesTab.jsx';
import PaginaApp from './PaginaApp.jsx';
import AuditoriaTab from './AuditoriaTab.jsx';
import FichaPersona from './FichaPersona.jsx';
import { AdminDatos, useDatos } from './datos.jsx';
import { DirectoOEquipo } from './Impacto.jsx';
import { useAlertas } from './AlertasSeguridad.jsx';
import s from './Admin.module.css';

const SECCIONES = [
  ['personas', 'Personas'],
  ['equipos', 'Equipos'],
  ['aplicaciones', 'Aplicaciones'],
  ['auditoria', 'Auditoría'],
];

// La ficha de persona se abre con ?persona=ID desde cualquier pestaña (tabla, equipo, aplicación, auditoría).
function FichaDesdeUrl() {
  const [params, setParams] = useSearchParams();
  const id = Number(params.get('persona')) || null;
  return (
    <FichaPersona
      id={id}
      onCerrar={() =>
        setParams((p) => {
          const n = new URLSearchParams(p);
          n.delete('persona');
          return n;
        })
      }
    />
  );
}

// Pregunta comun tras agregar personas a un equipo (buscador, "Agregar varios", copiar o mover, ficha, lote).
function PreguntaAlEntrar() {
  const ix = useDatos();
  return ix.alEntrar && ix.datos ? <DirectoOEquipo key={`${ix.alEntrar.equipoId}-${ix.alEntrar.ids.join(',')}`} /> : null;
}

export default function AdminPage() {
  const { usuario } = useAuth();
  const alertas = useAlertas();

  return (
    <AdminDatos>
      <Encabezado usuario={usuario} alertas={alertas} accion={<AccionEncabezado to="/">Ir a las aplicaciones</AccionEncabezado>} />

      <main className={s.main}>
        <div className={s.cabeceraPagina}>
          <div>
            <h1 className={s.titulo}>Administración</h1>
            <p className={s.lead}>Quién entra al portal y a qué aplicaciones.</p>
          </div>
          <nav className={s.tabs} aria-label="Secciones de administración">
            {SECCIONES.map(([ruta, nombre]) => (
              <NavLink key={ruta} to={ruta} className={({ isActive }) => `${s.tab} ${isActive ? s.tabOn : ''}`}>
                {nombre}
              </NavLink>
            ))}
          </nav>
        </div>

        <Routes>
          <Route index element={<Navigate to="personas" replace />} />
          <Route path="personas" element={<PersonasTab />} />
          <Route path="equipos" element={<EquiposTab />} />
          <Route path="aplicaciones" element={<AplicacionesTab />} />
          <Route path="aplicaciones/:slug" element={<PaginaApp />} />
          <Route path="accesos" element={<Navigate to="/admin/aplicaciones" replace />} />
          <Route path="auditoria" element={<AuditoriaTab alertas={alertas} />} />
          <Route path="*" element={<Navigate to="personas" replace />} />
        </Routes>
      </main>

      <FichaDesdeUrl />
      <PreguntaAlEntrar />
    </AdminDatos>
  );
}
