import {
  Injectable,
  ExecutionContext,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import { AuthService } from '../auth.service';
import { UsersService } from '../../users/users.service';

@Injectable()
export class GoogleAuthGuard extends AuthGuard('google') {
  constructor(
    private configService: ConfigService,
    private authService: AuthService,
    private usersService: UsersService,
  ) {
    super();
  }

  async canActivate(context: ExecutionContext) {
    const clientID = this.configService.get<string>('oauth.google.clientID');
    const clientSecret = this.configService.get<string>(
      'oauth.google.clientSecret',
    );
    
    if (!clientID || !clientSecret) {
      const req = context.switchToHttp().getRequest();
      // On-demand mock registration / login for development!
      const user = await this.usersService.findOrCreateOAuth(
        'google',
        'mock-google-id-12345',
        'mock-seller@burgerprints.com',
        'Mock Seller',
        'https://api.dicebear.com/7.x/bottts/svg?seed=mock-seller',
      );
      
      const tokens = await this.authService.generateTokens(user, 'google-oauth');
      req.user = tokens;
      return true;
    }
    
    return super.canActivate(context) as any;
  }

  /**
   * Carry the caller's desired post-login redirect (e.g. a Chrome extension's
   * chromiumapp.org URL) through the OAuth `state` so the callback can redirect
   * tokens back to wherever the flow started.
   */
  getAuthenticateOptions(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();
    const ext = req.query?.ext_redirect;
    if (typeof ext === 'string' && ext) {
      return {
        state: Buffer.from(JSON.stringify({ ext_redirect: ext })).toString(
          'base64url',
        ),
      };
    }
    return {};
  }
}
