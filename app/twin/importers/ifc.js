/* IFC importu (web-ifc 0.0.81, MPL-2.0, vendor/web-ifc — yalnız lazım olanda yüklənir, internetsiz işləyir).
   Mərtəbələr (IfcBuildingStorey, mənfi elevation → yeraltı), otaqlar (IfcSpace) və divarlar (IfcWall / IfcWallStandardCase).
   Divar həndəsəsi meshdən götürülür: plan proyeksiyasında əsas ox (PCA) → seqment, perpendikulyar en → qalınlıq. */

/* Plan nöqtələrindən divar seqmenti: əsas ox, uzunluq və qalınlıq (saf funksiya — node testi) */
export function wallFromPoints(points) {
  if (points.length < 2) { return null; }
  const meanX = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const meanZ = points.reduce((sum, point) => sum + point.z, 0) / points.length;
  let xx = 0; let zz = 0; let xz = 0;
  for (const point of points) { const dx = point.x - meanX; const dz = point.z - meanZ; xx += dx * dx; zz += dz * dz; xz += dx * dz; }
  const angle = 0.5 * Math.atan2(2 * xz, xx - zz);
  const ux = Math.cos(angle); const uz = Math.sin(angle);
  let minAlong = Infinity; let maxAlong = -Infinity; let minAcross = Infinity; let maxAcross = -Infinity;
  for (const point of points) {
    const dx = point.x - meanX; const dz = point.z - meanZ;
    const along = dx * ux + dz * uz; const across = -dx * uz + dz * ux;
    minAlong = Math.min(minAlong, along); maxAlong = Math.max(maxAlong, along);
    minAcross = Math.min(minAcross, across); maxAcross = Math.max(maxAcross, across);
  }
  const offset = (minAcross + maxAcross) / 2;
  const centerX = meanX - uz * offset; const centerZ = meanZ + ux * offset;
  return { x1: centerX + ux * minAlong, z1: centerZ + uz * minAlong, x2: centerX + ux * maxAlong, z2: centerZ + uz * maxAlong, thickness: maxAcross - minAcross, length: maxAlong - minAlong };
}

let apiPromise = null;
async function loadIfcApi() {
  if (!apiPromise) {
    apiPromise = (async () => {
      const module = await import(new URL('../../vendor/web-ifc/web-ifc-api.js', import.meta.url).href);
      const api = new module.IfcAPI();
      api.SetWasmPath(new URL('../../vendor/web-ifc/', import.meta.url).href, true);
      await api.Init(undefined, true);
      return { api, module };
    })();
  }
  return apiPromise;
}

/* Elementin mesh nöqtələri (dünya koordinatı, Y yuxarı) */
function elementPoints(api, modelID, expressID) {
  const points = [];
  let minY = Infinity; let maxY = -Infinity;
  const flat = api.GetFlatMesh(modelID, expressID);
  for (let index = 0; index < flat.geometries.size(); index += 1) {
    const placed = flat.geometries.get(index);
    const geometry = api.GetGeometry(modelID, placed.geometryExpressID);
    const vertices = api.GetVertexArray(geometry.GetVertexData(), geometry.GetVertexDataSize());
    const matrix = placed.flatTransformation;
    for (let offset = 0; offset < vertices.length; offset += 6) {
      const x = vertices[offset]; const y = vertices[offset + 1]; const z = vertices[offset + 2];
      const worldX = matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12];
      const worldY = matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13];
      const worldZ = matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14];
      points.push({ x: worldX, z: worldZ });
      minY = Math.min(minY, worldY); maxY = Math.max(maxY, worldY);
    }
    if (geometry.delete) { geometry.delete(); }
  }
  if (flat.delete) { flat.delete(); }
  return { points, minY, maxY };
}
function textValue(field) { return field && typeof field === 'object' && 'value' in field ? field.value : field; }

/* IFC faylını oxuyur: { storeys:[{name, elevation, walls:[], spaces:[]}], bounds, stats } */
export async function readIfc(bytes) {
  const { api, module } = await loadIfcApi();
  const modelID = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false });
  if (modelID < 0) { throw new Error('IFC faylı açılmadı'); }
  try {
    const storeys = [];
    const storeyIds = api.GetLineIDsWithType(modelID, module.IFCBUILDINGSTOREY);
    for (let index = 0; index < storeyIds.size(); index += 1) {
      const line = api.GetLine(modelID, storeyIds.get(index));
      storeys.push({ id: storeyIds.get(index), name: textValue(line.Name) || ('Mərtəbə ' + (index + 1)), elevation: Number(textValue(line.Elevation)) || 0, walls: [], spaces: [] });
    }
    storeys.sort((first, second) => first.elevation - second.elevation);
    const storeyFor = (minY) => {
      let chosen = storeys[0] || null;
      for (const storey of storeys) { if (minY >= storey.elevation - 0.15) { chosen = storey; } }
      return chosen;
    };
    const wallTypes = [module.IFCWALL, module.IFCWALLSTANDARDCASE].filter((type) => type !== undefined);
    let wallCount = 0; let spaceCount = 0;
    for (const type of wallTypes) {
      const ids = api.GetLineIDsWithType(modelID, type);
      for (let index = 0; index < ids.size(); index += 1) {
        const { points, minY, maxY } = elementPoints(api, modelID, ids.get(index));
        const wall = wallFromPoints(points);
        const storey = storeyFor(minY);
        if (!wall || !storey || wall.length < 0.2) { continue; }
        storey.walls.push({ ...wall, height: maxY - minY });
        wallCount += 1;
      }
    }
    const spaceIds = api.GetLineIDsWithType(modelID, module.IFCSPACE);
    for (let index = 0; index < spaceIds.size(); index += 1) {
      const line = api.GetLine(modelID, spaceIds.get(index));
      const { points, minY } = elementPoints(api, modelID, spaceIds.get(index));
      if (!points.length) { continue; }
      const storey = storeyFor(minY);
      if (!storey) { continue; }
      const xs = points.map((point) => point.x); const zs = points.map((point) => point.z);
      const minX = Math.min(...xs); const maxX = Math.max(...xs); const minZ = Math.min(...zs); const maxZ = Math.max(...zs);
      storey.spaces.push({ name: textValue(line.LongName) || textValue(line.Name) || ('Otaq ' + (index + 1)), rect: { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2, width: maxX - minX, depth: maxZ - minZ } });
      spaceCount += 1;
    }
    const xs = []; const zs = [];
    for (const storey of storeys) {
      for (const wall of storey.walls) { xs.push(wall.x1, wall.x2); zs.push(wall.z1, wall.z2); }
      for (const space of storey.spaces) { xs.push(space.rect.x - space.rect.width / 2, space.rect.x + space.rect.width / 2); zs.push(space.rect.z - space.rect.depth / 2, space.rect.z + space.rect.depth / 2); }
    }
    const bounds = xs.length ? { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) } : null;
    return { storeys, bounds, stats: { storeys: storeys.length, walls: wallCount, spaces: spaceCount } };
  } finally {
    api.CloseModel(modelID);
  }
}
