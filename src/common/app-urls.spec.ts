import { inoutLoginUrl } from './app-urls';

describe('inoutLoginUrl', () => {
  const prev = process.env.INOUT_LOGIN_URL;
  afterEach(() => {
    if (prev === undefined) delete process.env.INOUT_LOGIN_URL;
    else process.env.INOUT_LOGIN_URL = prev;
  });

  it('corrige el dominio viejo inout.cyclonet.com.co a app.cyclonet.com.co', () => {
    process.env.INOUT_LOGIN_URL = 'https://inout.cyclonet.com.co';
    expect(inoutLoginUrl()).toBe('https://app.cyclonet.com.co/login');
    process.env.INOUT_LOGIN_URL = 'https://inout.cyclonet.com.co/login';
    expect(inoutLoginUrl()).toBe('https://app.cyclonet.com.co/login');
    process.env.INOUT_LOGIN_URL = 'http://INOUT.cyclonet.com.co/';
    expect(inoutLoginUrl()).toBe('https://app.cyclonet.com.co/login');
  });

  it('deja igual una URL correcta o de desarrollo', () => {
    process.env.INOUT_LOGIN_URL = 'https://app.cyclonet.com.co/login';
    expect(inoutLoginUrl()).toBe('https://app.cyclonet.com.co/login');
    process.env.INOUT_LOGIN_URL = 'http://localhost:4201/login';
    expect(inoutLoginUrl()).toBe('http://localhost:4201/login');
  });

  it('sin variable usa el valor por defecto', () => {
    delete process.env.INOUT_LOGIN_URL;
    expect(inoutLoginUrl()).toBe('http://localhost:4201/login');
    expect(inoutLoginUrl('https://app.cyclonet.com.co/login')).toBe('https://app.cyclonet.com.co/login');
  });
});
