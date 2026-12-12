import { DataSource } from 'typeorm';
import { Application } from '../applications/entities/application.entity';
import { User } from '../users/entities/user.entity';
import { BasicData } from '../basic-data/entities/basic-data.entity';
import { NaturalPersonData } from '../natural-person-data/entities/natural-person-data.entity';
import { Rol } from '../roles/entities/rol.entity';
import { Menuoption } from '../menuoptions/entities/menuoption.entity';
import { RolMenuoption } from 'src/roles/entities/rol-menuoption.entity';
import { EntityCodeService } from '../entity-codes/services/entity-code.service';
import { EntityCode } from '../entity-codes/entities/entity-code.entity';

export default class InitialApplicationsSeed {
  public async run(dataSource: DataSource): Promise<void> {
    const appRepo = dataSource.getRepository(Application);
    const roleRepo = dataSource.getRepository(Rol);
    const menuRepo = dataSource.getRepository(Menuoption);
    const userRepo = dataSource.getRepository(User);
    const basicRepo = dataSource.getRepository(BasicData);
    const naturalRepo = dataSource.getRepository(NaturalPersonData);
    const entityCodeRepo = dataSource.getRepository(EntityCode);
    
    // Initialize entity code service
    const entityCodeService = new EntityCodeService(entityCodeRepo);
    await entityCodeService.initializeEntityCodes();

    // =============== 🔹 SEED APPLICATIONS ==================
    const applications = [
      // Authoriza
      {
        strName: 'Authoriza',
        strDescription: 'Control Access for Cyclonet Applications',
        strUrlImage:
          'https://res.cloudinary.com/dn8ki4idz/image/upload/v1783558299/Authoriza-logo_uayzga.png',
        strSlug: 'authoriza app',
        strTags: ['control access', 'security', 'users'],
        roles: [
          {
            strName: 'accountOwner',
            strDescription1: 'Account Owner',
            strDescription2: 'Owner of the account',
            menuOptions: [
              {
                strName: 'homeAuthoriza',
                strDescription: 'Home',
                strUrl: '/home',
                strIcon: 'house',
                strType: 'main_menu',
                ingOrder: 1,
              },
              {
                strName: 'usersAuthoriza',
                strDescription: 'Users',
                strUrl: '/users',
                strIcon: 'people',
                strType: 'main_menu',
                ingOrder: 2,
              },
              {
                strName: 'applicationsAuthoriza',
                strDescription: 'Applications',
                strUrl: '/applications',
                strIcon: 'window-stack',
                strType: 'main_menu',
                ingOrder: 3,
              },
              {
                strName: 'packagesAuthoriza',
                strDescription: 'Packages',
                strUrl: '/packages',
                strIcon: 'boxes',
                strType: 'main_menu',
                ingOrder: 4,
              },
              {
                strName: 'contractsAuthoriza',
                strDescription: 'Contracts',
                strUrl: '/contracts',
                strIcon: 'file-earmark-text',
                strType: 'main_menu',
                ingOrder: 5,
              },
              {
                strName: 'settingsAuthoriza',
                strDescription: 'Settings',
                strUrl: '/setup',
                strIcon: 'gear',
                strType: 'main_menu',
                ingOrder: 6,
              },
            ],
          },
          {
            strName: 'adminAuthoriza',
            strDescription1: 'Administrator',
            strDescription2: 'Full access',
            menuOptions: [
              {
                strName: 'homeAuthoriza',
                strDescription: 'Home',
                strUrl: '/home',
                strIcon: 'house',
                strType: 'main_menu',
                ingOrder: 1,
              },
              {
                strName: 'usersAuthoriza',
                strDescription: 'Users',
                strUrl: '/users',
                strIcon: 'people',
                strType: 'main_menu',
                ingOrder: 2,
              },
              {
                strName: 'applicationsAuthoriza',
                strDescription: 'Applications',
                strUrl: '/applications',
                strIcon: 'window-stack',
                strType: 'main_menu',
                ingOrder: 3,
              },
              {
                strName: 'packagesAuthoriza',
                strDescription: 'Packages',
                strUrl: '/packages',
                strIcon: 'boxes',
                strType: 'main_menu',
                ingOrder: 4,
              },
              {
                strName: 'contractsAuthoriza',
                strDescription: 'Contracts',
                strUrl: '/contracts',
                strIcon: 'file-earmark-text',
                strType: 'main_menu',
                ingOrder: 5,
              },
              {
                strName: 'settingsAuthoriza',
                strDescription: 'Settings',
                strUrl: '/setup',
                strIcon: 'gear',
                strType: 'main_menu',
                ingOrder: 6,
              },
            ],
          },
        ],
      },
      // InOut
      {
        strName: 'Inout',
        strDescription: 'Gestión de Inventario y Manufactura',
        strUrlImage:
          'https://res.cloudinary.com/dn8ki4idz/image/upload/v1783558772/logo_inout_ymcqms.png',
        strSlug: 'inout app',
        strTags: ['inventory', 'manufacturing', 'materials', 'products'],
        roles: [
          {
            strName: 'adminInout',
            strDescription1: 'Administrator',
            strDescription2: 'Full access to inventory and manufacturing',
            menuOptions: [
              // Dashboard común
              {
                strName: 'dashboardInout',
                strDescription: 'Inicio',
                strUrl: '/home',
                strIcon: 'house',
                strType: 'main_menu',
                ingOrder: 1,
              },
              // MÓDULO MANUFACTURA
              {
                strName: 'materialsInout',
                strDescription: 'Materiales',
                strUrl: '/materials',
                strIcon: 'box-seam',
                strType: 'main_menu',
                ingOrder: 6,
              },
              {
                strName: 'productsInout',
                strDescription: 'Productos',
                strUrl: '/products',
                strIcon: 'box',
                strType: 'main_menu',
                ingOrder: 7,
              },
              // Configuración común
              {
                strName: 'setupInout',
                strDescription: 'Configuración',
                strUrl: '/setting',
                strIcon: 'gear',
                strType: 'main_menu',
                ingOrder: 99,
              },
            ],
          },
          {
            strName: 'operatorInout',
            strDescription1: 'Operador',
            strDescription2: 'Puede registrar ventas, producción, entradas/salidas. No puede eliminar ni configurar.',
            menuOptions: [
              { strName: 'dashboardOperatorInout', strDescription: 'Inicio', strUrl: '/home', strIcon: 'house', strType: 'main_menu', ingOrder: 1 },
              { strName: 'materialsOperatorInout', strDescription: 'Materiales', strUrl: '/materials', strIcon: 'box-seam', strType: 'main_menu', ingOrder: 2 },
              { strName: 'productsOperatorInout', strDescription: 'Productos', strUrl: '/products', strIcon: 'box', strType: 'main_menu', ingOrder: 3 },
              { strName: 'commercialOperatorInout', strDescription: 'Comercial', strUrl: '/commercial', strIcon: 'shop', strType: 'main_menu', ingOrder: 4 },
            ],
          },
          {
            // Cocina: solo la pantalla de preparación (InOut limita sus rutas en el backend)
            strName: 'kitchenInout',
            strDescription1: 'Cocina',
            strDescription2: 'Solo ve la pantalla de preparación y avanza los pedidos que prepara.',
            menuOptions: [
              { strName: 'kitchenKitchenInout', strDescription: 'Cocina', strUrl: '/cocina', strIcon: 'fire', strType: 'main_menu', ingOrder: 1 },
            ],
          },
          {
            strName: 'viewerInout',
            strDescription1: 'Visor',
            strDescription2: 'Acceso solo lectura al panel, inventario y reportes.',
            menuOptions: [
              { strName: 'dashboardViewerInout', strDescription: 'Inicio', strUrl: '/home', strIcon: 'house', strType: 'main_menu', ingOrder: 1 },
              { strName: 'materialsViewerInout', strDescription: 'Materiales', strUrl: '/materials', strIcon: 'box-seam', strType: 'main_menu', ingOrder: 2 },
              { strName: 'productsViewerInout', strDescription: 'Productos', strUrl: '/products', strIcon: 'box', strType: 'main_menu', ingOrder: 3 },
            ],
          },
          {
            // Cliente de un tenant de InOut: solo un registro de cuenta (para
            // validarse igual que cualquier usuario de Authoriza y quedar
            // disponible en ventas/pedidos/indicadores), no un colaborador —
            // por eso sin menuOptions: no debe ver el panel interno de InOut.
            strName: 'clienteInout',
            strDescription1: 'Cliente',
            strDescription2: 'Cliente del negocio, usado en ventas, pedidos e indicadores. Sin acceso al panel interno.',
            menuOptions: [],
          },
        ],
      },
      // FactoNet
      {
        strName: 'Factonet',
        strDescription:
          'Invoice and payment management for Cyclonet Applications',
        strUrlImage:
          'https://res.cloudinary.com/dn8ki4idz/image/upload/v1783558645/FactoNet_1_khi11m.png',
        strSlug: 'factonet app',
        strTags: ['invoice', 'security', 'payment'],
        roles: [
          {
            strName: 'adminFactonet',
            strDescription1: 'Administrator',
            strDescription2: 'Full access',
            menuOptions: [
              {
                strName: 'homeFactonet',
                strDescription: 'Home',
                strUrl: '/home',
                strIcon: 'house',
                strType: 'main_menu',
                ingOrder: 0,
              },
              {
                id: '07ff9168-58af-4f34-a5a5-fd746fa525d0',
                strName: 'contratosFactonet',
                strDescription: 'Contracts',
                strUrl: '/contracts',
                strIcon: 'journal-richtext',
                strType: 'main_menu',
                ingOrder: 1,
                strSubmenus: [],
              },
              {
                id: '0dcd4725-5f61-40ed-9c5d-70ed7ecbd250',
                strName: 'facturasFactonet',
                strDescription: 'Invoices',
                strUrl: '/invoices',
                strIcon: 'file-earmark-text',
                strType: 'main_menu',
                ingOrder: 2,
                strSubmenus: [],
              },
              {
                id: 'e1872e8e-eeda-472f-a90d-22a52e5d52ef',
                strName: 'parametersFactonet',
                strDescription: 'Periods',
                strUrl: '/parametros-globales',
                strIcon: 'gear-fill',
                strType: 'main_menu',
                ingOrder: 3,
                strSubmenus: [],
              },
              {
                strName: 'invoiceParametersFactonet',
                strDescription: 'Invoice Parameters',
                strUrl: '/parametros-facturas',
                strIcon: 'sliders',
                strType: 'main_menu',
                ingOrder: 4,
                strSubmenus: [],
              },
            ],
          },
          {
            strName: 'adminInvoices',
            strDescription1: 'Invoice Administrator',
            strDescription2: 'Access only to invoices',
            menuOptions: [
              {
                strName: 'homeFactonetInvoices',
                strDescription: 'Home',
                strUrl: '/home',
                strIcon: 'house',
                strType: 'main_menu',
                ingOrder: 0,
              },
              {
                strName: 'facturasFactonetInvoices',
                strDescription: 'Invoices',
                strUrl: '/invoices',
                strIcon: 'file-earmark-text',
                strType: 'main_menu',
                ingOrder: 1,
                strSubmenus: [],
              },
            ],
          },
          {
            // Empresa que contrata FactoNet (planes FN): lleva su contabilidad y,
            // como cliente de CycloNet, ve y paga sus facturas.
            strName: 'empresaFactonet',
            strDescription1: 'Empresa',
            strDescription2: 'Contabilidad de su empresa y sus facturas con CycloNet',
            menuOptions: [
              {
                strName: 'homeFactonetInvoices',
                strDescription: 'Home',
                strUrl: '/home',
                strIcon: 'house',
                strType: 'main_menu',
                ingOrder: 0,
              },
              {
                strName: 'contabilidadFactonet',
                strDescription: 'Contabilidad',
                strUrl: '/contabilidad',
                strIcon: 'journal-bookmark',
                strType: 'main_menu',
                ingOrder: 1,
                strSubmenus: [],
              },
              {
                strName: 'facturasFactonetInvoices',
                strDescription: 'Invoices',
                strUrl: '/invoices',
                strIcon: 'file-earmark-text',
                strType: 'main_menu',
                ingOrder: 2,
                strSubmenus: [],
              },
            ],
          },
          {
            // Socio comercial: trae clientes con su código y ve aquí sus
            // clientes, sus comisiones y sus pagos (src/business-partners).
            strName: 'socioComercial',
            strDescription1: 'Socio comercial',
            strDescription2: 'Sus clientes referidos, sus comisiones y sus pagos',
            menuOptions: [
              {
                strName: 'comisionesSocioFactonet',
                strDescription: 'Mis comisiones',
                strUrl: '/mis-comisiones',
                strIcon: 'people',
                strType: 'main_menu',
                ingOrder: 0,
                strSubmenus: [],
              },
            ],
          },
          {
            // Contador o auxiliar invitado por la empresa: solo su contabilidad.
            strName: 'contadorFactonet',
            strDescription1: 'Contador',
            strDescription2: 'Solo la contabilidad de la empresa que lo invitó',
            menuOptions: [
              {
                strName: 'contabilidadFactonet',
                strDescription: 'Contabilidad',
                strUrl: '/contabilidad',
                strIcon: 'journal-bookmark',
                strType: 'main_menu',
                ingOrder: 1,
                strSubmenus: [],
              },
            ],
          },
        ],
      },
      // Kiri Finance
      {
        strName: 'Kiri',
        strDescription: 'Personal Finance Management - Kiri Finance',
        strUrlImage: 'https://res.cloudinary.com/dn8ki4idz/image/upload/v1784779804/logo_kiri.png',
        strSlug: 'kiri app',
        strTags: ['finance', 'personal', 'savings', 'debts', 'budget'],
        roles: [
          {
            strName: 'adminKiri',
            strDescription1: 'Administrator',
            strDescription2: 'Full access to Kiri Finance',
            menuOptions: [
              {
                strName: 'homeKiri',
                strDescription: 'Home',
                strUrl: '/home',
                strIcon: 'house',
                strType: 'main_menu',
                ingOrder: 0,
              },
              {
                strName: 'debtsKiri',
                strDescription: 'Debts',
                strUrl: '/debts',
                strIcon: 'credit-card',
                strType: 'main_menu',
                ingOrder: 1,
              },
              {
                strName: 'savingsKiri',
                strDescription: 'Savings',
                strUrl: '/savings',
                strIcon: 'piggy-bank',
                strType: 'main_menu',
                ingOrder: 2,
              },
              {
                strName: 'budgetKiri',
                strDescription: 'Budget',
                strUrl: '/budget',
                strIcon: 'wallet2',
                strType: 'main_menu',
                ingOrder: 3,
              },
              {
                strName: 'socialKiri',
                strDescription: 'Social',
                strUrl: '/social',
                strIcon: 'people',
                strType: 'main_menu',
                ingOrder: 4,
              },
              {
                strName: 'reportsKiri',
                strDescription: 'Reports',
                strUrl: '/reports',
                strIcon: 'graph-up',
                strType: 'main_menu',
                ingOrder: 5,
              },
            ],
          },
          {
            strName: 'userKiri',
            strDescription1: 'User',
            strDescription2: 'Basic access to Kiri Finance',
            menuOptions: [
              {
                strName: 'homeKiriUser',
                strDescription: 'Home',
                strUrl: '/home',
                strIcon: 'house',
                strType: 'main_menu',
                ingOrder: 0,
              },
              {
                strName: 'debtsKiriUser',
                strDescription: 'Debts',
                strUrl: '/debts',
                strIcon: 'credit-card',
                strType: 'main_menu',
                ingOrder: 1,
              },
              {
                strName: 'savingsKiriUser',
                strDescription: 'Savings',
                strUrl: '/savings',
                strIcon: 'piggy-bank',
                strType: 'main_menu',
                ingOrder: 2,
              },
              {
                strName: 'budgetKiriUser',
                strDescription: 'Budget',
                strUrl: '/budget',
                strIcon: 'wallet2',
                strType: 'main_menu',
                ingOrder: 3,
              },
            ],
          },
        ],
      },
      // Shotra (Short Trades)
      {
        strName: 'Shotra',
        strDescription: 'Marketplace de servicios profesionales - Short Trades',
        strUrlImage: 'https://res.cloudinary.com/dn8ki4idz/image/upload/v1789576124/shotra_placa_lqyu6y.png',
        strSlug: 'shotra app',
        strTags: ['marketplace', 'services', 'professional', 'delivery', 'trades'],
        roles: [
          {
            strName: 'adminShotra',
            strDescription1: 'Administrator',
            strDescription2: 'Full access to Shotra marketplace',
            menuOptions: [
              {
                strName: 'homeShotra',
                strDescription: 'Home',
                strUrl: '/home',
                strIcon: 'house',
                strType: 'main_menu',
                ingOrder: 0,
              },
              {
                strName: 'feedShotra',
                strDescription: 'Explorar',
                strUrl: '/feed',
                strIcon: 'search',
                strType: 'main_menu',
                ingOrder: 1,
              },
              {
                strName: 'requestsShotra',
                strDescription: 'Solicitudes',
                strUrl: '/requests',
                strIcon: 'list-task',
                strType: 'main_menu',
                ingOrder: 2,
              },
              {
                strName: 'proposalsShotra',
                strDescription: 'Propuestas',
                strUrl: '/proposals',
                strIcon: 'chat-left-text',
                strType: 'main_menu',
                ingOrder: 3,
              },
              {
                strName: 'contractsShotra',
                strDescription: 'Contratos',
                strUrl: '/contracts',
                strIcon: 'file-earmark-check',
                strType: 'main_menu',
                ingOrder: 4,
              },
              {
                strName: 'profileShotra',
                strDescription: 'Perfil',
                strUrl: '/profile',
                strIcon: 'person',
                strType: 'main_menu',
                ingOrder: 5,
              },
            ],
          },
          {
            strName: 'userShotra',
            strDescription1: 'User',
            strDescription2: 'Basic access to Shotra marketplace',
            menuOptions: [
              {
                strName: 'feedShotraUser',
                strDescription: 'Explorar',
                strUrl: '/feed',
                strIcon: 'search',
                strType: 'main_menu',
                ingOrder: 0,
              },
              {
                strName: 'requestsShotraUser',
                strDescription: 'Solicitudes',
                strUrl: '/requests',
                strIcon: 'list-task',
                strType: 'main_menu',
                ingOrder: 1,
              },
              {
                strName: 'proposalsShotraUser',
                strDescription: 'Propuestas',
                strUrl: '/proposals',
                strIcon: 'chat-left-text',
                strType: 'main_menu',
                ingOrder: 2,
              },
              {
                strName: 'profileShotraUser',
                strDescription: 'Perfil',
                strUrl: '/profile',
                strIcon: 'person',
                strType: 'main_menu',
                ingOrder: 3,
              },
            ],
          },
        ],
      },
      // Magenta (Maintenance General Tasks): gestión de mantenimiento para técnicos.
      // MVP para el técnico independiente (tecnicoMagenta). Las rutas del menú
      // son las que implementa Frontend_Magenta. Logo: por defecto hasta subirlo.
      {
        strName: 'Magenta',
        strDescription: 'Maintenance General Tasks - Gestión de mantenimiento para técnicos',
        strSlug: 'magenta app',
        strTags: ['maintenance', 'technicians', 'work orders', 'equipment', 'mantenimiento'],
        roles: [
          {
            strName: 'tecnicoMagenta',
            strDescription1: 'Técnico',
            strDescription2: 'Técnico independiente: agenda, órdenes de trabajo, clientes y equipos',
            menuOptions: [
              {
                strName: 'homeMagenta',
                strDescription: 'Inicio',
                strUrl: '/home',
                strIcon: 'house',
                strType: 'main_menu',
                ingOrder: 0,
              },
              {
                strName: 'agendaMagenta',
                strDescription: 'Agenda',
                strUrl: '/agenda',
                strIcon: 'calendar-week',
                strType: 'main_menu',
                ingOrder: 1,
              },
              {
                strName: 'workOrdersMagenta',
                strDescription: 'Órdenes de trabajo',
                strUrl: '/ordenes',
                strIcon: 'clipboard-check',
                strType: 'main_menu',
                ingOrder: 2,
              },
              {
                strName: 'clientsMagenta',
                strDescription: 'Clientes',
                strUrl: '/clientes',
                strIcon: 'people',
                strType: 'main_menu',
                ingOrder: 3,
              },
              {
                strName: 'equipmentMagenta',
                strDescription: 'Equipos',
                strUrl: '/equipos',
                strIcon: 'tools',
                strType: 'main_menu',
                ingOrder: 4,
              },
              {
                strName: 'accountMagenta',
                strDescription: 'Mi cuenta',
                strUrl: '/cuenta',
                strIcon: 'person',
                strType: 'main_menu',
                ingOrder: 5,
              },
            ],
          },
        ],
      },
      // Kotiza (Cotizador inteligente): el negocio arma su catálogo con precios,
      // sus clientes cotizan solos por un QR o enlace y negocian por chat.
      // Las rutas del menú son las de Frontend_Cotizador.
      {
        strName: 'Kotiza',
        strDescription: 'Cotizador inteligente - Tus clientes cotizan solos, tú cierras el trato',
        strSlug: 'kotiza app',
        strTags: ['quotes', 'cotizaciones', 'cotizador', 'pricing', 'negocios'],
        roles: [
          {
            strName: 'userKotiza',
            strDescription1: 'Negocio',
            strDescription2: 'Negocio que cotiza: catálogo con precios, cotizaciones y chat con sus clientes',
            menuOptions: [
              {
                strName: 'homeKotiza',
                strDescription: 'Inicio',
                strUrl: '/inicio',
                strIcon: 'house',
                strType: 'main_menu',
                ingOrder: 0,
              },
              {
                strName: 'quotesKotiza',
                strDescription: 'Cotizaciones',
                strUrl: '/cotizaciones',
                strIcon: 'file-text',
                strType: 'main_menu',
                ingOrder: 1,
              },
              {
                strName: 'catalogKotiza',
                strDescription: 'Catálogo',
                strUrl: '/catalogo',
                strIcon: 'grid',
                strType: 'main_menu',
                ingOrder: 2,
              },
              {
                strName: 'profileKotiza',
                strDescription: 'Perfil',
                strUrl: '/perfil',
                strIcon: 'person',
                strType: 'main_menu',
                ingOrder: 3,
              },
            ],
          },
        ],
      },
    ];

    for (const appData of applications) {
      let app = await appRepo.findOne({ where: { strName: appData.strName } });
      if (!app) {
        const appCode = await entityCodeService.generateCode('Application');
        app = appRepo.create({
          strName: appData.strName,
          strDescription: appData.strDescription,
          strUrlImage: appData.strUrlImage,
          strSlug: appData.strSlug,
          strTags: appData.strTags,
          code: appCode,
        });
        await appRepo.save(app);
        console.log('✅ Application created:', app.strName, 'Code:', appCode);
      }

      for (const roleData of appData.roles) {
        let role = await roleRepo.findOne({
          where: { strName: roleData.strName },
        });
        if (!role) {
          const roleCode = await entityCodeService.generateCode('Rol');
          role = roleRepo.create({
            strName: roleData.strName,
            strDescription1: roleData.strDescription1,
            strDescription2: roleData.strDescription2,
            strApplication: app,
            code: roleCode,
          });

          await roleRepo.save(role);
          console.log('✅ Role created:', role.strName, 'Code:', roleCode);
        }

        for (const menu of roleData.menuOptions) {
          let existsMenu = await menuRepo.findOne({
            where: { strName: menu.strName },
          });
          if (!existsMenu) {
            existsMenu = menuRepo.create({
              ...menu,
            });
            await menuRepo.save(existsMenu);
            console.log('✅ Menu created:', existsMenu.strName);
          }

          // Check if rol-menuoption relationship already exists
          const rolMenuoptionRepo = dataSource.getRepository(RolMenuoption);
          const existingRelation = await rolMenuoptionRepo.findOne({
            where: {
              rol: { id: role.id },
              menuoption: { id: existsMenu.id }
            }
          });

          if (!existingRelation) {
            const rolMenuoption = rolMenuoptionRepo.create({
              rol: role,
              menuoption: existsMenu,
            });
            await rolMenuoptionRepo.save(rolMenuoption);
            console.log('✅ Rol-Menu relationship created:', role.strName, '-', existsMenu.strName);
          }
        }
      }
    }
  }
}
