import express from 'express';
import cors from 'cors';
import pool from './db.js';

const app = express();

app.use(cors());
app.use(express.json());

function formatDateTime(value) {
  return value ? String(value).replace(' ', 'T') : null;
}

function normalizeRecord(row) {
  const entryTime = formatDateTime(row.Fecha_hora_entrada);
  const exitTime = formatDateTime(row.Fecha_hora_salida);
  const userLabel =
    row.Tipo_usuario === 'Alumno'
      ? [row.AlumnoNombre, row.AlumnoApellidos].filter(Boolean).join(' ')
      : [row.MaestroNombre, row.MaestroApellidos].filter(Boolean).join(' ');

  const userDetail =
    row.Tipo_usuario === 'Alumno'
      ? row.Carrera
        ? `${row.Carrera}${row.Cuatrimestre ? ` · ${row.Cuatrimestre}° cuatrimestre` : ''}`
        : 'Alumno'
      : row.Departamento || 'Profesor';

  return {
    id: row.Id_entrada,
    dateKey: entryTime ? entryTime.slice(0, 10) : null,
    entryTime,
    exitTime,
    type: row.Tipo_usuario,
    matricula: row.Matricula,
    idMaestro: row.Id_maestro,
    reasonId: row.Id_motivo,
    reason: row.MotivoDescripcion,
    status: row.Id_salida ? 'outside' : 'inside',
    userLabel,
    userDetail,
  };
}

async function fetchRecordById(id) {
  const [records] = await pool.query(
    `
      SELECT
        e.Id_entrada,
        e.Tipo_usuario,
        e.Matricula,
        e.Id_maestro,
        e.Id_motivo,
        e.Fecha_hora_entrada,
        s.Id_salida,
        s.Fecha_hora_salida,
        a.Nombre AS AlumnoNombre,
        a.Apellidos AS AlumnoApellidos,
        a.Carrera,
        a.Cuatrimestre,
        m.Nombre AS MaestroNombre,
        m.Apellidos AS MaestroApellidos,
        m.Departamento,
        mo.Descripcion AS MotivoDescripcion
      FROM Entradas e
      LEFT JOIN Salidas s ON s.Id_entrada = e.Id_entrada
      LEFT JOIN Alumnos a ON a.Matricula = e.Matricula
      LEFT JOIN Maestros m ON m.Id_maestro = e.Id_maestro
      INNER JOIN Motivos mo ON mo.Id_motivo = e.Id_motivo
      WHERE e.Id_entrada = ?
      LIMIT 1
    `,
    [id],
  );

  return records[0] ? normalizeRecord(records[0]) : null;
}

async function fetchRecords(whereClause = '', params = []) {
  const [rows] = await pool.query(
    `
      SELECT
        e.Id_entrada,
        e.Tipo_usuario,
        e.Matricula,
        e.Id_maestro,
        e.Id_motivo,
        e.Fecha_hora_entrada,
        s.Id_salida,
        s.Fecha_hora_salida,
        a.Nombre AS AlumnoNombre,
        a.Apellidos AS AlumnoApellidos,
        a.Carrera,
        a.Cuatrimestre,
        m.Nombre AS MaestroNombre,
        m.Apellidos AS MaestroApellidos,
        m.Departamento,
        mo.Descripcion AS MotivoDescripcion
      FROM Entradas e
      LEFT JOIN Salidas s ON s.Id_entrada = e.Id_entrada
      LEFT JOIN Alumnos a ON a.Matricula = e.Matricula
      LEFT JOIN Maestros m ON m.Id_maestro = e.Id_maestro
      INNER JOIN Motivos mo ON mo.Id_motivo = e.Id_motivo
      ${whereClause}
      ORDER BY e.Fecha_hora_entrada DESC, e.Id_entrada DESC
    `,
    params,
  );

  return rows.map(normalizeRecord);
}

app.get('/api/health', async (_request, response, next) => {
  try {
    await pool.query('SELECT 1');
    response.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.get('/api/motivos', async (_request, response, next) => {
  try {
    const [rows] = await pool.query('SELECT Id_motivo, Descripcion FROM Motivos ORDER BY Id_motivo ASC');
    response.json(rows);
  } catch (error) {
    next(error);
  }
});

app.get('/api/maestros', async (_request, response, next) => {
  try {
    const [rows] = await pool.query(
      'SELECT Id_maestro, Matricula_M, Nombre, Apellidos, Departamento FROM Maestros ORDER BY Apellidos ASC, Nombre ASC',
    );
    response.json(rows);
  } catch (error) {
    next(error);
  }
});

app.get('/api/maestros/:matricula', async (request, response, next) => {
  try {
    const { matricula } = request.params;
    const [rows] = await pool.query(
      'SELECT Id_maestro, Matricula_M, Nombre, Apellidos, Departamento FROM Maestros WHERE Matricula_M = ? LIMIT 1',
      [matricula],
    );

    if (!rows[0]) {
      return response.status(404).json({ message: 'Maestro no encontrado' });
    }

    response.json(rows[0]);
  } catch (error) {
    next(error);
  }
});

app.get('/api/alumnos/:matricula', async (request, response, next) => {
  try {
    const { matricula } = request.params;
    const [rows] = await pool.query(
      'SELECT Matricula, Nombre, Apellidos, Carrera, Cuatrimestre FROM Alumnos WHERE Matricula = ? LIMIT 1',
      [matricula],
    );

    if (!rows[0]) {
      return response.status(404).json({ message: 'Alumno no encontrado' });
    }

    response.json(rows[0]);
  } catch (error) {
    next(error);
  }
});

app.get('/api/entradas', async (_request, response, next) => {
  try {
    const records = await fetchRecords();
    response.json(records);
  } catch (error) {
    next(error);
  }
});

app.post('/api/entradas', async (request, response, next) => {
  try {
    const { tipo_usuario: tipoUsuario, matricula, id_maestro: idMaestro, id_motivo: idMotivo } = request.body;

    if (!['Alumno', 'Profesor'].includes(tipoUsuario)) {
      return response.status(400).json({ message: 'Tipo de usuario inválido' });
    }

    if (!Number.isInteger(Number(idMotivo))) {
      return response.status(400).json({ message: 'Debes seleccionar un motivo válido' });
    }

    if (tipoUsuario === 'Alumno') {
      if (!matricula) {
        return response.status(400).json({ message: 'La matrícula es obligatoria para alumnos' });
      }

      const [alumnos] = await pool.query('SELECT Matricula FROM Alumnos WHERE Matricula = ? LIMIT 1', [matricula]);

      if (!alumnos[0]) {
        return response.status(404).json({ message: 'La matrícula no existe en Alumnos' });
      }

      const [result] = await pool.query(
        'INSERT INTO Entradas (Tipo_usuario, Matricula, Id_maestro, Id_motivo) VALUES (?, ?, NULL, ?)',
        [tipoUsuario, matricula, Number(idMotivo)],
      );

      const createdRecord = await fetchRecordById(result.insertId);
      return response.status(201).json(createdRecord);
    }

    if (!Number.isInteger(Number(idMaestro))) {
      return response.status(400).json({ message: 'Debes seleccionar un maestro válido' });
    }

    const [maestros] = await pool.query('SELECT Id_maestro FROM Maestros WHERE Id_maestro = ? LIMIT 1', [Number(idMaestro)]);

    if (!maestros[0]) {
      return response.status(404).json({ message: 'El maestro no existe' });
    }

    const [result] = await pool.query(
      'INSERT INTO Entradas (Tipo_usuario, Matricula, Id_maestro, Id_motivo) VALUES (?, NULL, ?, ?)',
      [tipoUsuario, Number(idMaestro), Number(idMotivo)],
    );

    const createdRecord = await fetchRecordById(result.insertId);
    return response.status(201).json(createdRecord);
  } catch (error) {
    next(error);
  }
});

app.post('/api/salidas', async (request, response, next) => {
  try {
    const { tipo_usuario: tipoUsuario, matricula, id_maestro: idMaestro } = request.body;

    let searchQuery = '';
    let searchParams = [];

    if (tipoUsuario === 'Profesor' || idMaestro) {
      if (!Number.isInteger(Number(idMaestro))) {
        return response.status(400).json({ message: 'Debes seleccionar un maestro válido para registrar la salida' });
      }

      searchQuery = 'WHERE e.Tipo_usuario = ? AND e.Id_maestro = ? AND s.Id_salida IS NULL';
      searchParams = ['Profesor', Number(idMaestro)];
    } else {
      if (!matricula) {
        return response.status(400).json({ message: 'La matrícula es obligatoria para registrar la salida' });
      }

      searchQuery = 'WHERE e.Tipo_usuario = ? AND e.Matricula = ? AND s.Id_salida IS NULL';
      searchParams = ['Alumno', matricula];
    }

    const [pendingEntries] = await pool.query(
      `
        SELECT e.Id_entrada
        FROM Entradas e
        LEFT JOIN Salidas s ON s.Id_entrada = e.Id_entrada
        ${searchQuery}
        ORDER BY e.Fecha_hora_entrada DESC, e.Id_entrada DESC
        LIMIT 1
      `,
      searchParams,
    );

    if (!pendingEntries[0]) {
      return response.status(404).json({ message: 'No se encontró una entrada activa para esa persona' });
    }

    const idEntrada = pendingEntries[0].Id_entrada;
    const [insertResult] = await pool.query('INSERT INTO Salidas (Id_entrada) VALUES (?)', [idEntrada]);
    const updatedRecord = await fetchRecordById(idEntrada);

    return response.status(201).json({
      id: insertResult.insertId,
      record: updatedRecord,
    });
  } catch (error) {
    next(error);
  }
});

app.use((error, _request, response, _next) => {
  const statusCode = error.statusCode || 500;
  response.status(statusCode).json({
    message: error.message || 'Error interno del servidor',
  });
});

export default app;