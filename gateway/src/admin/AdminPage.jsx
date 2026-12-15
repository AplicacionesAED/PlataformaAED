import { NavLink, Navigate, Route, Routes, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import { Aviso } from '../components/ui.jsx';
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
  // Administracion delegada: quien administra una o varias apps (no el portal) ve solo Aplicaciones, reducida a las suyas.
  const delegado = !usuario?.esAdmin;
  const alertas = useAlertas(!delegado);
  const secciones = delegado ? SECCIONES.filter(([ruta]) => ruta === 'aplicaciones') : SECCIONES;
  const inicio = delegado && usuario.administra?.length === 1 ? `aplicaciones/${usuario.administra[0].slug}` : delegado ? 'aplicaciones' : 'personas';

  return (
    <AdminDatos>
      <Encabezado usuario={usuario} alertas={alertas} accion={<AccionEncabezado to="/">Ir a las aplicaciones</AccionEncabezado>} />

      <main className={s.main}>
        <div className={s.cabeceraPagina}>
          <div>
            <h1 className={s.titulo}>Administración</h1>
            <p className={s.lead}>{delegado ? `Las aplicaciones que administras: ${usuario.administra.map((a) => a.nombre).join(', ')}.` : 'Quién entra al portal y a qué aplicaciones.'}</p>
          </div>
          <nav className={s.tabs} aria-label="Secciones de administración">
            {secciones.map(([ruta, nombre]) => (
              <NavLink key={ruta} to={ruta} className={({ isActive }) => `${s.tab} ${isActive ? s.tabOn : ''}`}>
                {nombre}
              </NavLink>
            ))}
          </nav>
        </div>

        {usuario?.suplantadoPor && (
          <div className={s.avisoLectura}>
            <Aviso tipo="info">Modo lectura: ves la administración tal como la ve {usuario.nombre}, pero no puedes cambiar nada mientras entras como esta persona.</Aviso>
          </div>
        )}
        <Routes>
          <Route index element={<Navigate to={inicio} replace />} />
          {!delegado && <Route path="personas" element={<PersonasTab />} />}
          {!delegado && <Route path="equipos" element={<EquiposTab />} />}
          <Route path="aplicaciones" element={<AplicacionesTab />} />
          <Route path="aplicaciones/:slug" element={<PaginaApp />} />
          <Route path="accesos" element={<Navigate to="/admin/aplicaciones" replace />} />
          {!delegado && <Route path="auditoria" element={<AuditoriaTab alertas={alertas} />} />}
          <Route path="*" element={<Navigate to={inicio} replace />} />
        </Routes>
      </main>

      {!delegado && <FichaDesdeUrl />}
      {!delegado && <PreguntaAlEntrar />}
    </AdminDatos>
  );
}
