import { v2 as cloudinary } from 'cloudinary';
import { CloudinaryService } from './cloudinary.service';

/** El PDF del contrato se lee por la API firmada: la entrega pública de PDF está bloqueada. */
describe('CloudinaryService.pdfFetchUrl', () => {
  const svc = Object.create(CloudinaryService.prototype) as CloudinaryService;
  beforeAll(() => cloudinary.config({ cloud_name: 'demo', api_key: '123', api_secret: 'abc' }));

  it('convierte la URL pública de un raw en una descarga firmada por la API', () => {
    const url = svc.pdfFetchUrl('https://res.cloudinary.com/demo/raw/upload/v1796760772/contracts/contract_DC00042.pdf');
    expect(url).toContain('api.cloudinary.com/v1_1/demo/raw/download');
    expect(url).toContain('public_id=contracts%2Fcontract_DC00042.pdf');
    expect(url).toContain('signature=');
  });

  it('una URL que no es de Cloudinary queda igual', () => {
    expect(svc.pdfFetchUrl('https://otro.sitio/contrato.pdf')).toBe('https://otro.sitio/contrato.pdf');
  });
});
